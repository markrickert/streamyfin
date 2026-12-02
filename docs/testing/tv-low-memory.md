# Mac test plan: `perf/tv-low-memory` on simulators, emulators and Maestro

A one-day plan for checking the `perf/tv-low-memory` branch against `develop` on a Mac. Every command is unverified on the Mac until the pilot runs it.

## 0. Scope notes

- **Home stays live while blurred.** Commit `c0eaa22a` removed its freeze. Test progressive row mounting and tab round-trip latency on Home. Test deferred mounting and freezing on **Settings**.
- On tvOS, native tabs retain Settings after its first visit. Android TV uses `router.replace` and can remount a tab. A repeat Settings mount is a failure only on a retained tab.
- The inspected branch changes JavaScript and TypeScript without changing native source, plugins, `app.json`, or `bun.lock`. Pin both revisions and identify each installed artifact by hash. Sources: `git log develop..perf/tv-low-memory`, `components/home/Home.tv.tsx`, `components/tv/DeferredTabContent.tsx`, `app/(auth)/(tabs)/_layout.tsx`.

## 1. Assumptions

**Unverified on the Mac.** The commands below are for macOS Bash on Apple Silicon. Runtime availability, build success, Maestro focus reporting, Instruments attachment, and timings must be established during the pilot.

Use full Xcode, CocoaPods, Android SDK command-line tools, emulator and platform tools, JDK 17, Bun 1.4.4, Maestro 2.8.0, Python 3.11+, and FFmpeg with H.264 and AAC. Use Node `^22.19.0` for the native fixture. Run `bun run ios:install-metal-toolchain` before the Apple build.

From the source checkout, record the full revisions and create disposable worktrees. On resume, reuse a listed worktree only after verifying its HEAD.

```bash
BASE_SHA=$(git rev-parse 'develop^{commit}')
BRANCH_SHA=$(git rev-parse 'perf/tv-low-memory^{commit}')
# Outside the checkout: worktrees nested under .scratchpad would be crawled by Jest and Biome.
TREES=../sfperf-trees
mkdir -p "$TREES"

git worktree add --detach "$TREES/fixture" "$BRANCH_SHA"
git worktree add --detach "$TREES/branch-tv" "$BRANCH_SHA"
git worktree add --detach "$TREES/develop-tv" "$BASE_SHA"
git worktree add --detach "$TREES/branch-phone" "$BRANCH_SHA"
git worktree add --detach "$TREES/reassure" "$BRANCH_SHA"
```

Use the **fixture checkout as the driver’s working directory**. Keep its scripts, flows, manifest and private artifacts under `.scratchpad/tv-perf/`. Build commands run from the stated build worktree. Paths below are relative to the relevant checkout. The candidate’s inspected revisions were `f8c2e280` and `1207d793`; record any difference before comparing results.

## 2. Device matrix and create/boot commands

| Role | Select from installed or available targets | Use |
|---|---|---|
| `tvos-1080p` | Compatible Apple TV simulator type at 1080p | Required; first pilot and native memory trace |
| `atv-1080p` | Android TV or Google TV ARM64 image, 1080p television profile, 2048 MiB RAM | Required; D-pad, grid and PSS |
| `ios-phone` | iPhone on the newest compatible installed iOS runtime | Required; shared routes and preferences |
| `android-phone` | Pixel-class phone, Google APIs ARM64 image, API 34 preferred | Required; shared routes and preferences |
| `tvos-4k`, `ipad` | Compatible 4K Apple TV or iPad | Optional; reuse the corresponding simulator `.app` |

Discover exact IDs before creating anything:

```bash
xcrun simctl list runtimes --json
xcrun simctl list devicetypes --json
xcrun simctl list devices --json
sdkmanager --list
avdmanager list device -c
emulator -list-avds
adb devices -l
```

For Apple, intersect an available runtime’s `supportedDeviceTypes` with the installed types. If missing, run `xcodebuild -downloadPlatform tvOS` or `xcodebuild -downloadPlatform iOS`, then rediscover. For Android, select an actual package ID ending in `;arm64-v8a`, with `android-tv` or `google-tv` for TV and `google_apis` for phone. Record the hardware profile separately.

**Idempotence rule.** Give devices a run-specific `sfperf-` prefix. For each role, the driver reads `.scratchpad/tv-perf/run-state.json` and inventories the device. Create an absent role once. Reuse only a recorded match for UDID/runtime/type or AVD name/image/profile. Stop on a conflicting name. Record `created_by_run` immediately after creation and `started_by_run` separately at boot.

Execute these Apple commands on the indicated branches, with variables from discovery:

```bash
# New role only. Persist the returned UDID before booting.
UDID=$(xcrun simctl create "$NAME" "$TYPE_ID" "$RUNTIME_ID")

# Recorded device in Shutdown state only.
xcrun simctl boot "$UDID"

# Both newly booted and already-running devices.
xcrun simctl bootstatus "$UDID" -b
```

For Android, install the selected image and create an absent AVD without `--force`:

```bash
sdkmanager "$IMAGE_ID"
printf 'no\n' | avdmanager create avd \
  --name "$AVD" --package "$IMAGE_ID" --device "$PROFILE"
```

For a stopped AVD, choose an even emulator console port. Recheck **both** ports immediately before launch. The driver runs this block only for a device it is starting:

```bash
ADB_PORT=$((CONSOLE_PORT + 1))
if lsof -nP -iTCP:"$CONSOLE_PORT" -sTCP:LISTEN ||
   lsof -nP -iTCP:"$ADB_PORT" -sTCP:LISTEN; then
  exit 1
fi

args=(-avd "$AVD" -port "$CONSOLE_PORT" -no-snapshot)
if [ "$ROLE" = atv-1080p ]; then args+=(-memory 2048); fi
emulator "${args[@]}" >"$BOOT_LOG" 2>&1 &
EMU_PID=$!
SERIAL="emulator-$CONSOLE_PORT"
```

Record PID and serial. Give boot 15 minutes. Require `adb -s "$SERIAL" shell getprop sys.boot_completed` to return `1` and `adb -s "$SERIAL" emu avd name` to match. On TV, verify `android.software.leanback`, display dimensions and effective memory. Apply CI’s three disabled Android animation scales consistently to the benchmark AVDs. Cross-check inventory with `e2e/bench/devices.py --json`.

## 3. Fixture

Use the **expanded throwaway fixture with `SYNCPLAY_BACKEND=native`** by default. It exposes additional library folders through the fixture’s own media mapping. Docker’s existing `compose.yml` mounts only the three stock catalog folders and fixture media. Time-box expansion and qualification to **60 minutes after the stock server is ready**.

1. In the dedicated fixture checkout, select free Jellyfin, Seerr and Radarr ports using `lsof`; pass the documented `SYNCPLAY_*` identities and ports on first setup. Run `SYNCPLAY_BACKEND=native bun run e2e:setup`, then `bun run e2e:seed`. Keep setup output private. The stock seed checks exact counts, so keep its library roots intact.
2. Write `.scratchpad/tv-perf/expand_fixture.py` as a standalone post-seed step. Under separate fixture-state folders, generate the **entire performance inventory and all artwork before registering or scanning those libraries**. Reuse `catalog_seed.py` for template media and NFOs. Create one library with **at least 400 uniquely sorted movies**, a short library with 1–3 items, an empty section, and enough populated movie/show libraries to yield **10–12 displayed Home sections**. Give movies distinct local `poster.jpg` and `backdrop.jpg` files. Include distinct series and season posters.
3. Register the folders through Jellyfin using `backend().host_path(...)`, with immediate refresh disabled. Request one scan. For **both** fixture accounts, prepare a resumable item of sufficient duration and mark the first episode of a series watched. Verify Resume and Next Up actually return those items. Prepare two saved TV accounts, one PIN-protected, for the Switch User check.
4. Save a manifest of counts, sorted item IDs, image tags/checksums, Home section order, user preferences and progress. Verify as each account that item **325** exists in the deep library and has artwork. Identify a populated late Home row beyond two viewports and an empty section before it. If qualification times out, mark the dependent grid, artwork or Home measurements blocked and continue independent checks.
5. Put `.scratchpad/tv-perf/jf_proxy.py` in front of Jellyfin for request and delay checks. Bind a checked-free loopback port. Preserve normal traffic and record only timestamps, item/section identifiers and allowlisted sizing parameters. Qualify it with **one known cold image request**. Pass the proxy URL as `SERVER_URL` for these flows. On Android run `adb -s "$SERIAL" reverse "tcp:$PORT" "tcp:$PORT"` for each fixture/proxy port in use, including Seerr if needed. Repeat after emulator or adb restart.

Fixture contracts: `e2e/suites/syncplay/README.md`, `seed.py`, `catalog_seed.py`, `backend.py`, and `compose.yml` in that suite.

## 4. Builds

Apply the revision-appropriate selectors in §6 **before** each initial build. Use `branch-tv` and `develop-tv` for paired TV builds. Use `branch-phone` for both mobile regression builds. Keep diagnostic counters in separately identified diagnostic artifacts. Release memory runs use artifacts without counters.

In each build worktree, run `bun install --frozen-lockfile`. Run **one** of `bun run prebuild:tv` or `bun run prebuild` there. Both clean the generated native projects. Set `TV_FLAG=1` for TV and `TV_FLAG=0` for mobile during subsequent builds. Leave fake Cast disabled.

**Apple.** If prebuild did not install pods, run `EXPO_TV="$TV_FLAG" pod install --project-directory=ios`. Immediately inspect the installed `MPVKit.xcframework` `Info.plist` with `plutil -p`. For tvOS, require one `AvailableLibraries` entry with platform `tvos`, variant `simulator`, and architecture `arm64`. Select the generated app workspace and scheme with `xcodebuild -list -json -workspace "$WORKSPACE"`. Use `appletvsimulator` or `iphonesimulator` as `SDK`.

```bash
export EXPO_TV="$TV_FLAG" NODE_ENV=production RCT_NO_LAUNCH_PACKAGER=1
xc=(-workspace "$WORKSPACE" -scheme "$SCHEME" -configuration Release
    -sdk "$SDK" -destination "id=$UDID" -derivedDataPath .scratchpad/dd
    ARCHS=arm64 ONLY_ACTIVE_ARCH=YES CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO)

xcodebuild "${xc[@]}" build
xcodebuild "${xc[@]}" -showBuildSettings -json > .scratchpad/build-settings.json
```

Select the application entry matching the bundle identifier in `app.json`. Resolve `APP` from its `TARGET_BUILD_DIR` and `FULL_PRODUCT_NAME`. Inspect the actual bundle resource named by the generated build and verify it is nonempty. Boot and wait before installation, then run `xcrun simctl install "$UDID" "$APP"` and `xcrun simctl launch "$UDID" "$APP_ID"`. The repo’s standalone simulator helper hard-codes `iphonesimulator`.

**Android.** From the corresponding TV or mobile worktree:

```bash
EXPO_TV="$TV_FLAG" NODE_ENV=production \
  ORG_GRADLE_PROJECT_reactNativeArchitectures=arm64-v8a \
  bun run build:android:local

APK=android/app/build/outputs/apk/release/app-release.apk
unzip -l "$APK" | grep 'assets/index.android.bundle'
adb -s "$SERIAL" install -r "$APK"
```

Verify package and ABI. Accept each artifact after a cold launch reaches its expected login or Home using embedded JS. Store the APK or archived `.app`, SHA-256, bundle hash, selector patch and build log under `.scratchpad/tv-perf/builds/<sha>/<role>/`, separating Release and diagnostic artifacts. After a selector change, do an incremental Release build, reinstall, and rehash. Use `scripts/ci/repack-android.ts` only if its repack has been verified for that artifact.

## 5. Gate 0 / pilot

1. Build **one branch Apple TV artifact first**. Sign in through the actual TV server and account forms. Reuse the authenticated session for subsequent journeys. Verify focus on two adjacent controls, a common Library selector, and a known item destination.
2. Plan tvOS as a **manual Simulator Remote lane**. Stock Maestro 2.8.0 is expected to lack usable tvOS support. Limit its probe to ten minutes for launch, hierarchy, direction, Select and Menu. If any part fails, use the remote with the same step IDs and results. Do not spend the day creating a UI-test target.
3. Build the matching `develop-tv` Apple artifact. Run **one paired deep-grid journey** through page 10 with a trace for each revision. Require matching checkpoint item IDs, the correct app PID, and readable memory evidence. Use the observed journey duration to set the deep-flow timeout. This is the gate for multiplying builds and runs.
4. When Android TV enters the matrix, perform its real TV login and probe Maestro `focused: true` on two adjacent **non-input** controls. If it cannot distinguish them, use manual observation or a diagnostic focus indicator for edge checks. Use Center plus a unique destination assertion for item activation.

## 6. Selectors

Use `id:` on native controls or an unambiguous visible label. Inspect the hierarchy first. Use no coordinate taps. Keep experimental flows under `.scratchpad/tv-perf/flows/`.

| Surface | Selector strategy |
|---|---|
| Shared A/B journey | Use common library names, fixture item identities, remote keys and Android TV’s `tv-nav-*`. Add equivalent revision-specific IDs only where needed. |
| Login and mobile | Reuse mobile `login-server-url`, `login-connect`, `intro-done` and `more-tab`. Add missing IDs to TV Add Server, URL/connect, account fields and submit controls. |
| Branch Home and Settings | Reuse `home-scroll` and `home-row-<index>`. Add a loader ID, descriptor-keyed Settings controls, and separate IDs for each stepper button and displayed value. |
| Grid and tabs | Identify the grid, toolbar actions, native tab triggers and actual focusable cards. Scope card IDs by surface and fixture item ID. |

Mark branch-only loader, descriptor and lazy-row assertions **N/A on `develop`**. Keep the navigation workload identical. Source: `e2e/README.md`.

## 7. Flows

Run the existing `e2e/suites/cast/flows/smoke-launch.yml` first on both phones because it clears app state. The optional `e2e/suites/seerr/flows/series-request-more.yml` belongs on the **host-account mobile lane**. Cast playback is outside this matrix.

| New flow | Journey and pass criterion |
|---|---|
| `tv-login-root.yml` | From clean state, complete TV form login, reach populated Home, terminate and relaunch signed in. Pass when the tabs index reaches Home without a blank screen. |
| `tv-home-rows.yml` | Run with populated hero on, then hero off and Home backdrop on. Move horizontally, navigate down past the empty section to the late populated row, open its known item, and return. Repeat Home ↔ Library three times. Require reachable content and the correct detail. Score mount timing in §8. |
| `tv-library-grid.yml` | Use the recorded sort. Cross page boundaries, activate a known deep item, return, move up to the toolbar and down into content. In the short library, verify Left/Right at both edges keeps focus in the grid. Change text scale and verify Home cards resize and library columns recompute. Restore the starting scale. |
| `tv-settings.yml` | Arrive along the tab bar; focus stays there until Down. From a known unlocked state, enable subtitle background and verify opacity **60 → 65 → 70 → 65**. Restore 60 and the original toggle. Change an option and reopen it. Cancel the Switch User PIN overlay and verify focus returns to Switch User. Revisit Settings; check retained state on tvOS and persisted values on Android TV. |
| `tv-tabs-back.yml` | Traverse Home → Library → detail → Back/Menu → Settings → Home. Android Back at a non-Home root returns Home. tvOS Menu pops one level in detail and allows system exit at Home. Do the exit check last. |
| `mobile-shared.yml` | Sign in, cold-launch to Home, visit each mobile tab, open Library → item → Back, and change a server-backed media preference in More → Settings. Verify the Jellyfin value, persistence after relaunch, and preservation of an unrelated preference. Restore the original value. |

On Android TV, use one full key name per command, such as `pressKey: Remote Dpad Right`, `pressKey: Remote Dpad Center`, or `pressKey: back`. On tvOS replay the same step IDs with the remote.

## 8. Measurements

Use the same target, fixture, item order, resolution, density, text scale, account state and input sequence for each TV pair. Run one warm-up, then **at least three measured pairs**, alternating revision order. Restore the documented starting state before each cold sample, including saved credentials where needed; Apple SecureStore can survive uninstall. Measure warm revisits separately. Record raw values, median, range and paired differences.

| Claim | Evidence and decision |
|---|---|
| Home mounts progressively | In the diagnostic build log row mounts, scroll offset and viewport; correlate with proxy requests. Home starts with three slots and fills toward **two viewports from the current offset**. Roughly 5–6 rows may mount before scrolling at 1080p; that count is unverified and is not a gate. Pass when a known far row stays unmounted and unfetched until approached, the empty section does not pull in the remainder, and the final populated row is reachable. |
| Grid bounds live cards | Count mounted cards by ID in comparable diagnostic runs. Record column count and live cards at entry and pages 2, 5 and 10. `initialNumToRender` is `tvColumns * 3`; allow for the retained initial region. Confirm page 10 with request `StartIndex=324` and a focused item from that page. Pass when older cards outside the retained region leave the mounted set as loaded pages increase and can be revisited. |
| Process memory and frame cost | Use **one continuous recording per Release run**, attached to the verified PID. Mark idle Home, grid entry, pages 2/5/10, return Home, and 30 seconds settled. On Apple use Instruments Allocations plus VM Tracker/footprint. Discover the target/template with `xcrun xctrace list devices` and `xcrun xctrace list templates`; use `xcrun xctrace record --device "$TRACE_DEVICE" --template "$TEMPLATE" --attach "$PID" --time-limit "$DURATION" --output "$TRACE"`. On Android sample `adb -s "$SERIAL" shell dumpsys meminfo "$APP_ID"` through the journey and verify PID continuity. Record total PSS, native and graphics values, and **sampled peak**. Use scoped `dumpsys gfxinfo "$APP_ID" reset` and `framestats` around the same input sequence for p95/jank. Credit an improvement only beyond observed spread. Score memory independently of live-card bounds. |
| Artwork and glow | Using cold image caches, inspect a poster, landscape episode, episode-detail series and season posters, hero, and standalone Home backdrop. Check `fillWidth` and `fillHeight` against each drawn box converted to physical pixels and rounded up in 100-pixel steps. Check `maxWidth=1920` and `maxHeight=1920` on box requests. Confirm correct art and aspect ratios. Visually inspect rounded glow and clipping on hero, poster and season cards. Attribute fewer offscreen passes only if the simulator diagnostic isolates those layers. |
| Apple image cache | Record actual screen width in physical pixels. After launch, attach LLDB to the verified diagnostic PID and inspect `SDImageCache.sharedImageCache.config.maxMemoryCost`. **LLDB method unverified**; if unreadable, report native configuration unverified. Expect 8,388,608 bytes at 1920 px, 33,554,432 at 3840 px, and 128 MiB on iPhone. The 1080p value is parity with `develop`. Android’s cache API is a no-op for this check. |
| Settings deferral and freeze | Count heavy Settings mounts and renders. Record first focus, loader presentation, mount and first actionable row separately. On the normal path, inspect prefetch of user, server info and cultures. On a fresh session, delay **one confirmed outstanding** preference request through the proxy, then release it and verify current values. `DeferredTabContent.test.tsx` owns the two-second timeout assertion. On retained tvOS Settings require zero mounts before first focus, one first mount, zero subtree renders during a relevant blurred update, and current values without remount on reveal. Record Android remounts separately. |
| Render isolation and tab latency | In the diagnostic build compare per-card renders on an unrelated settings write and a text-scale write. Expect zero scale-driven updates for the first and updated dimensions for the second. Count unaffected Settings-row renders and native tab-trigger renders on route-only navigation. Record actual Home/Settings round-trip latency. Use `constants/TVTypography.test.tsx`, `components/tv/settings/settingsTabRoot.test.tsx`, `components/tv/DeferredTabContent.test.tsx`, `components/common/FreezeWhenBlurred.test.tsx`, and `components/TabsIndexGate.test.tsx` for deterministic coverage. |

Run Reassure **exclusively in its clean disposable worktree on an idle Mac**. Use the exact device baseline SHA. Keep `.reassure/output.json`, `.reassure/output.md`, and the classified report:

```bash
bun install --frozen-lockfile
bun run perf:baseline:branch "$BASE_SHA"
bun run perf
bun scripts/reassure-report.ts .reassure/output.json .reassure/comment.md
git rev-parse HEAD
```

Verify HEAD returned to the branch SHA. Investigate any increased render count or duration regression meeting **both** 1 ms and 10%. Report the explanation or unresolved regression. Apply `docs/conventions/performance.md` to classification.

## 9. Orchestration

- Use one scratch `run_matrix.py` with `devices`, `build`, `install`, `flows`, `measure`, and `report` commands. Dispatch each step to `maestro` or `manual`. Both write revision, artifact hash, role, step ID, driver, attempt, outcome and evidence location.
- Run every `python3 e2e/bench/maestro.py --syncplay` invocation **from the fixture-owning checkout**, always with `--device "$DEVICE_ID"` and `--flow "$FLOW"`. Read the guest identity from fixture credentials and pass `--env "USERNAME=$GUEST_NAME"` on the second lane. Keep Seerr on the host lane. Short flows get `--timeout 300`; derive the deep-grid timeout from the pilot.
- Verify `maestro test --help` for `--debug-output` and its placement. The repo wrapper does not forward that option. Have the scratch adapter inject the verified option into the underlying Maestro `test` command, with a unique directory per attempt. Maestro driver port numbers are **unverified**: resolve them for the installed version, then guard them with `lsof` immediately before launch. Serialize lanes if they cannot bind independently.
- Functional runs may overlap one Apple and one Android lane, serially per device. Run measurements alone, with builds and scans finished. Leave other developers’ devices running and record contention. Retry an identified boot or driver-attach failure once and preserve both attempts.
- Scope logs by serial or UDID, PID and time window. Keep raw hierarchies, failure screenshots, proxy logs, traces and samples private under `.scratchpad/tv-perf/`. Write summary JSON and redacted Markdown through `e2e/bench/report.py` under `e2e/reports/<date>/`; share only the reviewed redacted summary.
- Remove each owned forward with `adb -s "$SERIAL" reverse --remove "tcp:$PORT"`. Stop only processes and devices marked `started_by_run`. Run `bun run e2e:down` only from the disposable fixture checkout this run created, after retaining evidence.

## 10. Day schedule

| Time | Work and exit gate |
|---|---|
| 09:00–10:00 | Pin SHAs, create worktrees, check tools/ports, apply initial selectors, start fixture setup and first branch Apple TV build. Inspect MPVKit immediately after pods. |
| 10:00–11:30 | Qualify fixture and proxy. Complete real TV login, remote/focus and selector checks. Build the pilot’s matching `develop-tv` artifact and save one paired page-10 trace before expanding the matrix. |
| 11:30–13:00 | Build the second TV and its matching baseline, then the two branch phone artifacts. Run Android focus probe, phone smoke and shared-route flows. Run `bun run test:unit` and `bun run e2e:bench:test` outside profiling windows. |
| 13:00–15:15 | Run the TV journeys and remaining paired Release samples serially. Count the pilot pair only if its workload, artifacts and checkpoints match. |
| 15:15–16:15 | Run diagnostic counters, delayed Settings, artwork/glow and Apple cache checks. Reserve an exclusive idle window for Reassure. |
| 16:15–17:00 | Classify results as pass, fail, inconclusive, blocked or N/A. Save redacted evidence and tear down owned resources. Attempt 4K or iPad only after required coverage. |

If the pilot slips, preserve the two TV journeys, paired deep-grid memory evidence, and Settings checks first. Report missing samples explicitly.

## 11. Risks and open decisions

1. **Fixture source.** Default to the expanded native throwaway. A private bench server remains an option if it can provide equivalent catalog, account state, artwork and request evidence.
2. **Selector patch fate.** Keep selectors and flows local for this run. Decide afterward whether to include them on this branch or submit a separate E2E change.
3. **Physical Apple TV HD follow-up.** Simulator results establish same-host relative behavior. Decide from the paired traces whether to repeat the deep-grid and tab round trip on a 2 GB Apple TV HD for device memory pressure and remote latency.
