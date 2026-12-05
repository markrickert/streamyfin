# Reuse native builds locally

Run `bun run ios`, `bun run ios:tv`, `bun run android` or `bun run android:tv` as usual. Expo prepares the native project and synchronizes CocoaPods before consulting the cache. Physical iOS and tvOS devices compile locally.

| Mode | Apple simulator | Android device or emulator |
| --- | --- | --- |
| Debug | Use the default configuration | Use the default variant |
| Release | Append `--configuration Release` | Append `--variant release` |

Debug clients load the working tree from Metro. Pass `--port <port>` to select the dev server port. Each Release hit repacks the current JS, assets and Expo config into a fresh copy and verifies its embedded bundle. Expo installs and launches the result. Local Release bundles use a sentinel Sentry DSN.

The provider checks disk before GitHub. By default it trusts artifacts produced from branches in `streamyfin/streamyfin`. To trust your fork, set `STREAMYFIN_BUILD_CACHE_REPO=<owner>/<repo>`. Remote lookup uses `GITHUB_TOKEN` or the credentials from `gh auth login`. Set `STREAMYFIN_BUILD_CACHE_DIR` to use an isolated cache. Previously downloaded CI artifacts work offline.

CI publishes arm64 simulator builds and universal Android Debug APKs for 90 days. The universal Android Release APKs double as the sideload downloads and expire after seven days. After expiry, including on ARM devices, Expo compiles locally when disk has no compatible base. Intel Macs build simulator apps locally. Pass `--no-build-cache` to request a clean local Apple simulator build. Android checks the actual APK against the selected device's primary ABI. Pass `--device <serial>` to select one of several attached devices. `--all-arch` requires a local build covering the configured architecture set.

Run `bun run prebuild` for phone or `bun run prebuild:tv` for TV when switching forms. Prebuild regenerates the native directories. Preserve intentional edits to generated files before running it. Set `STREAMYFIN_BUILD_CACHE=0` while testing manual native changes. Regenerate the matching project before re-enabling the cache. A same-form generated project can be stale even when the tracked inputs match. Fake Cast builds bypass cache lookup. Changes to effective native config, including Sentry upload configuration or the iOS build number, can require a local build.

A miss prints a reason and Expo proceeds with the local build. Only downloads from CI populate the disk cache. A successful local build leaves the next run cold until a matching CI artifact is available. Android Release repacks use the standard React Native debug signing key. If Android reports a signing conflict, preserve the installed app and its data. Build with its original signing key and disable the cache, or run the cached build on a separate device or emulator.
