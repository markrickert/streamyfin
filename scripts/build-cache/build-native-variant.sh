#!/usr/bin/env bash
set -eo pipefail
unset SENTRY_AUTH_TOKEN REPACK_IOS_BUILD_NUMBER GITHUB_TOKEN GH_TOKEN

verify_apk() {
  local actual expected
  actual=$(unzip -Z1 "$1" | awk -F/ '$1 == "lib" && $3 ~ /[.]so$/ {print $2}' | sort -u)
  expected=$(bun -e 'import {configuredAbis} from "./scripts/build-cache/variants.ts"; console.log(configuredAbis.sort().join("\n"))')
  [[ "$actual" == "$expected" ]] || { echo "::error::Packaged APK architectures differ from buildArchs"; return 1; }
}

if [[ "${1:-}" == verify-apk ]]; then
  verify_apk "${2:?Expected APK path}"
  exit
fi

ARTIFACT_NAME=$(bun scripts/build-cache/cli.ts name "$VARIANT" "$FINGERPRINT")
echo "name=$ARTIFACT_NAME" >> "$GITHUB_OUTPUT"
IFS=- read -r v_os v_form v_config _ <<<"$VARIANT"
# Simulator .app bundles contain symlinks and file modes that upload-artifact's
# zip flattens unless wrapped in a tar first.
build_ios_simulator() {
  local xc_config="$1"
  local sdk
  if [ "$v_form" = "tv" ]; then
    sdk="appletvsimulator"
  elif [ "$v_form" = "phone" ]; then
    sdk="iphonesimulator"
  else
    echo "::error::No build recipe for $VARIANT"
    exit 1
  fi

  shopt -s nullglob
  workspaces=(ios/*.xcworkspace)
  [ "${#workspaces[@]}" -eq 1 ] || {
    echo "::error::Expected one .xcworkspace under ios/, found ${#workspaces[@]}"
    exit 1
  }
  workspace="${workspaces[0]}"
  scheme=$(basename "$workspace" .xcworkspace)
  derived="$RUNNER_TEMP/native-$v_form/DerivedData"
  extra_args=()
  if [ "$xc_config" = "Release" ]; then
    # Simulator Release builds need no Apple cert or provisioning profile.
    extra_args+=(CODE_SIGNING_ALLOWED=NO)
  fi

  # Compile only the host arm64 slice: the x86_64 half of a universal
  # simulator build doubles compile time and no CI consumer is Intel.
  xcodebuild \
    -workspace "$workspace" \
    -scheme "$scheme" \
    -configuration "$xc_config" \
    -sdk "$sdk" \
    -derivedDataPath "$derived" \
    ARCHS=arm64 \
    ONLY_ACTIVE_ARCH=YES \
    "${extra_args[@]}" \
    build

  products="$derived/Build/Products/${xc_config}-${sdk}"
  apps=("$products"/*.app)
  [ "${#apps[@]}" -eq 1 ] || {
    echo "::error::Expected one .app under $products, found ${#apps[@]}"
    exit 1
  }
  app_name=$(basename "${apps[0]}")
  if [[ "$xc_config" == Release && -n "$(find "${apps[0]}" -type l -print -quit)" ]]; then
    echo "::error::repack-app cannot preserve simulator bundle symlinks"
    return 1
  fi
  tar_path="$artifact_dir/${ARTIFACT_NAME}.tar"
  # COPYFILE_DISABLE=1 stops macOS tar from adding AppleDouble (._*) files.
  COPYFILE_DISABLE=1 tar --format pax -cf "$tar_path" -C "$products" "$app_name"
  echo "artifact_path=$tar_path" >> "$GITHUB_OUTPUT"
}

# Each variant uploads from its own directory before the next build can
# overwrite the Gradle output or replace the generated project.
artifact_dir="$GITHUB_WORKSPACE/build/native-$v_form/$VARIANT"
mkdir -p "$artifact_dir"

if [[ "$v_os" == android && "$v_config" == debug ]]; then
  (cd android && ./gradlew :app:assembleDebug)
  apk=android/app/build/outputs/apk/debug/app-debug.apk
  verify_apk "$apk"
  echo "artifact_path=$apk" >> "$GITHUB_OUTPUT"
elif [[ "$v_os" == ios && "$v_config" == release ]]; then
  export NODE_ENV=production
  build_ios_simulator Release
elif [[ "$v_os" == ios && "$v_config" == debug ]]; then
  build_ios_simulator Debug
else
  echo "::error::No build recipe for $VARIANT"
  exit 1
fi
