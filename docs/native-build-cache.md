# Reuse native builds locally

Run `bun run ios`, `bun run ios:tv`, `bun run android` or `bun run android:tv` as usual. Expo prepares the native project and synchronizes CocoaPods before consulting the cache. Physical iOS and tvOS devices compile locally.

| Mode | Apple simulator | Android device or emulator |
| --- | --- | --- |
| Debug | Use the default configuration | Use the default variant |
| Release | Append `--configuration Release` | Append `--variant release` |

Debug clients load the working tree from Metro. Pass `--port <port>` to select the dev server port. Each Release hit repacks the current JS, assets and Expo config into a fresh copy and verifies its embedded bundle. Expo installs and launches the result. A cached Release repack uses a sentinel Sentry DSN. A full local Release build does not: without `EXPO_PUBLIC_SENTRY_DSN` it reports to the production Sentry project, so set that variable to your own DSN or to an invalid one first.

The provider checks disk before GitHub. It checks the `streamyfin/streamyfin` cache first, followed by the caches for GitHub repositories in this checkout’s remotes. It checks `origin` first among remotes, then the rest by remote name. Previously downloaded CI artifacts work offline.

On a disk miss, the provider searches upstream CI first. If upstream has no usable build or the request fails, it checks each remote with GitHub and searches its CI only if it is a direct fork of `streamyfin/streamyfin`. The first compatible build wins. Remote lookup uses `GITHUB_TOKEN` or the credentials from `gh auth login`. To restrict both disk and GitHub lookup to one repository, set the optional `STREAMYFIN_BUILD_CACHE_REPO=<owner>/<repo>` override. Set `STREAMYFIN_BUILD_CACHE_DIR` to use an isolated cache.

CI publishes arm64 simulator builds and universal Android Debug APKs for 90 days. The universal Android Release APKs double as the sideload downloads and expire after seven days. After expiry, including on ARM devices, Expo compiles locally when disk has no compatible base. Intel Macs build simulator apps locally. Pass `--no-build-cache` to request a clean local Apple simulator build. Android checks the actual APK against the selected device's primary ABI. Pass `--device <serial>` to select one of several attached devices. `--all-arch` requires a local build covering the configured architecture set.

Run `bun run prebuild` for phone or `bun run prebuild:tv` for TV when switching forms. Prebuild regenerates the native directories. Preserve intentional edits to generated files before running it. Set `STREAMYFIN_BUILD_CACHE=0` while testing manual native changes. Regenerate the matching project before re-enabling the cache. A same-form generated project can be stale even when the tracked inputs match. Fake Cast builds bypass cache lookup. Changes to effective native config, including Sentry upload configuration or the iOS build number, can require a local build.

A miss prints a reason and Expo proceeds with the local build. Only downloads from CI populate the disk cache. A successful local build leaves the next run cold until a matching CI artifact is available. Android Release repacks use the standard React Native debug signing key. If Android reports a signing conflict, preserve the installed app and its data. Build with its original signing key and disable the cache, or run the cached build on a separate device or emulator.

## Reading the output

Follow the `[build cache]` lines in the Expo terminal. The 12-character fingerprint identifies the native inputs. A disk hit skips GitHub. On a remote hit, compare the selected run, creation date and size with the artifact in Actions. Download progress shows the size received and the percentage; the final rate is the average over the transfer.

A Release hit ends like this (example paths shortened):

```text
[build cache] inspection passed (ABI arm64-v8a)
[build cache] repacking Release with the working-tree bundle
[build cache] repacked product verified (embedded bundle, ABI arm64-v8a)
[build cache] Release repack finished in 8.4 s
[build cache] using cached build /cache/repack-…/out/Streamyfin.apk
```

A cold cache without a credential ends like this:

```text
[build cache] disk cache miss
[build cache] skipping GitHub streamyfin/streamyfin, example/project (token source: none)
[build cache] building locally: No GitHub token (token source: none). Run gh auth login or set GITHUB_TOKEN.
```

| Diagnostic | Next step |
| --- | --- |
| 401 | Refresh the invalid or expired credential named under `token source`. |
| 403 or 429 with a rate limit | Wait until the reset time shown in your local time zone, or authenticate with an available quota. |
| 403 with a token and repository access denied | Check fine-grained token repository access, Actions read permission and organization SSO. |
| 404 | Check access to the repository named in the output and that the artifact still exists. |
| Expired artifact, wrong repository or no match | Run CI upstream or in a detected fork for the same variant and fingerprint. With an override, run CI in the selected repository. Local lookup accepts any same-repository branch up to expiry. The trusted branch/PR filter and early rebuild window apply to CI. |
