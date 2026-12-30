# Reuse CI's debug builds

Most changes to Streamyfin only touch JavaScript, so you don't need to compile
the native app for them. `bun run ios`, `ios:tv`, `android` and `android:tv`
download a debug build that CI has already compiled, install it, and load your
JavaScript from Metro. You don't have to set anything up or sign in.

## How a build is matched

A [fingerprint](../fingerprint.config.js) is a hash of everything that goes into
the native app. A CI build is used only when its fingerprint matches yours. If
you change native code or a native dependency, your fingerprint changes and Expo
compiles the app on your machine until CI publishes a matching build.

CI builds the APK for `arm64-v8a`, `armeabi-v7a` and `x86_64`. On a 32-bit x86
emulator, pass `--no-build-cache`.

The command looks in three places, in this order:

1. `~/.streamyfin/build-cache`, where earlier downloads are kept.
2. The builds published by `streamyfin`.
3. The builds published by your fork, meaning the owner of your `origin` remote.

If none of them has a match, or a download fails, Expo compiles as usual. The
lines starting with `[build cache]` in your terminal say what happened.

## When it always compiles

- Release builds.
- iOS and tvOS on an Intel Mac, because CI builds simulator apps for Apple
  silicon only.
- When fake Cast devices are on, with `STREAMYFIN_FAKE_CAST_DEVICES=1` or
  `ORG_GRADLE_PROJECT_streamyfinFakeCastDevices=true`.
- When you pass `--no-build-cache` or set `BUILD_CACHE=0`.

Pass `--no-build-cache` if you edit files by hand in the generated `ios` or
`android` folders, or in `node_modules`. The fingerprint does not see those
edits, so a downloaded build would not include them. Changes saved in
`patches/` are seen. On iOS the flag also makes Xcode build from clean. On
Android it turns off Gradle's build cache, but Gradle still reuses what it
already built in the project.

The cache covers the iOS and tvOS simulators and Android. A physical iPhone,
iPad or Apple TV needs a local build.

## Where the builds come from

`.github/workflows/build-cache.yml` publishes them to GitHub's container
registry, in a package named `streamyfin-build-cache`. It runs on pushes to
`develop` and only builds what is missing. A pull request does not start it: a
branch without native changes uses the builds of `develop`.

To publish the builds of a branch that changes native code, start the workflow
by hand on that branch, from the Actions tab or with
`gh workflow run build-cache.yml --ref <branch>`. The branch must contain the
workflow.

## Disk space

`~/.streamyfin/build-cache` keeps the three builds you used last of each kind:
iOS, tvOS, Android phone and Android TV. Older ones are deleted when you use
another build of the same kind. To free all the space, delete the folder. The
next run downloads what it needs again.
