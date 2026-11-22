# Color refactor: screenshot comparison on iOS and Android phones

Run on 2026-11-22 for the `refactor/colors` branch, which moves every color onto the tokens of
`constants/Colors.ts` and regenerates the Kotlin, Swift and Tailwind copies. Procedure:
[../screenshot-comparison.md](../screenshot-comparison.md).

## Summary

- Five of twelve screens changed on both platforms, by 0.06% to 0.83% of their pixels. The other
  seven, and the first-run login and intro screens, are within the noise of two identical builds.
- The changes are the token rounding the refactor describes. Pure white text became the `foreground`
  token, `#ECEDEE`. The Seerr request and movie badges moved to `success` and `info`. Several grays
  became `foregroundMuted`, `#9ca3af`.
- Two things deserve a look in review: one element goes the other way, to pure white (the Home hero's
  progress bar), and Android's active tab pill changed color on every screen.
- Building the branch for iOS found a defect, fixed in `648666ddd`: the download widget did not
  compile. Details below.
- Not covered: Apple TV, Android TV, the Seerr request sheet.

## Setup

| | |
| --- | --- |
| Before | `develop` at `68af07d44` |
| After | `refactor/colors` at `fb57c8d83`, plus the widget source fix `648666ddd` applied before building |
| iOS | iPhone 17 Pro simulator, iOS 26.1, release build, status bar overridden except the clock (masked) |
| Android | `Pixel_10` emulator, Android 16 (API 36), 1080x2424, release build, SystemUI demo mode |
| Data | A throwaway Jellyfin account on a server with frozen content, and a Seerr server with a matching user |
| Runs per platform | `before` and `noise` (a second run of the same build, on the same sign-in), then `after` with its own fresh sign-in and Seerr connection |

Both refs branch from the same `develop` commit, so the diff between the builds is the refactor and
nothing else.

## Results

Drift is the share of pixels that differ. The noise floor is the drift between two runs of the same
build, so a screen is `changed` only when it clears it.

### iOS

| Screen | Drift | Noise | Verdict | Main color shifts |
| --- | --- | --- | --- | --- |
| 10-seerr-discover | 0.73% | 0.00% | changed | `#FFFFFF → #ECEDEE`, `#16A34A → #22C55E`, `#2259D6 → #3B82F6` |
| 11-seerr-search | 0.68% | 0.00% | changed | `#FFFFFF → #ECEDEE`, `#16A34A → #22C55E`, `#235BD6 → #3B82F6` |
| 05-settings | 0.16% | 0.00% | changed | `#9899A1 → #9CA3AF`, `#FFFFFF → #ECEDEE`, `#8E8D91 → #9CA3AF` |
| 07-library-movies | 0.06% | 0.00% | changed | `#FFFFFF → #ECEDEE`, `#A3A3A3 → #9CA3AF`, `#FEFEFE → #EBECED` |
| 01-home | 0.06% | 0.00% | changed | `#FFFFFF → #ECEDEE`, `#EDEEEE → #FFFFFF`, `#EAECEB → #FFFFFF` |
| 09-item-details, 02-search, 03-libraries, 04-more, 06-sessions, 08-library-music, 12-seerr-detail | 0.00% to 0.01% | 0.00% | unchanged | |
| 00-login, 00-intro | 0.00% | n/a | unchanged | |

### Android

| Screen | Drift | Noise | Verdict | Main color shifts |
| --- | --- | --- | --- | --- |
| 10-seerr-discover | 0.70% | 0.01% | changed | `#FFFFFF → #ECEDEE`, `#16A34A → #22C55E`, `#392C3B → #2F1C41` |
| 11-seerr-search | 0.64% | 0.02% | changed | `#FFFFFF → #ECEDEE`, `#16A34A → #22C55E`, `#392C3B → #2F1C41` |
| 05-settings | 0.15% | 0.02% | changed | `#392C3B → #2F1C41`, `#9899A1 → #9CA3AF`, `#FFFFFF → #ECEDEE` |
| 01-home | 0.08% | 0.02% | changed | `#392C3B → #2F1C41`, `#FFFFFF → #ECEDEE`, `#EDF0EF → #FFFFFF` |
| 07-library-movies | 0.06% | 0.02% | changed | `#FFFFFF → #ECEDEE`, `#392C3B → #2F1C41`, `#A3A3A3 → #9CA3AF` |
| 08-library-music, 09-item-details, 12-seerr-detail, 02-search, 03-libraries, 04-more, 06-sessions | 0.00% to 0.03% | 0.02% | unchanged | |
| 00-login, 00-intro | 0.00% to 0.01% | n/a | unchanged | |

## What the shifts are

Where a shift lands was found by locating its pixels in one screenshot.

| Before | After | Token on `refactor/colors` | Where |
| --- | --- | --- | --- |
| `#FFFFFF` | `#ECEDEE` | `foreground` | Body and title text on every changed screen |
| `#16A34A` | `#22C55E` | `success` | The green request badge on Seerr posters |
| `#2259D6`, `#235BD6` | `#3B82F6` | `info` | The blue movie badge on Seerr posters |
| `#9899A1`, `#8E8D91`, `#A3A3A3` | `#9CA3AF` | `foregroundMuted` | Secondary text: poster years and subtitles, Settings captions |
| `#392C3B` | `#2F1C41` | `primarySubtle` (20% `primary`) over `surface` | Android only: the active tab pill, on every screen |
| `#EDF0EF`, `#EDEEEE` | `#FFFFFF` | `white` | Home: a one-pixel line across the hero card, its progress bar |

The link blue and the red of `Log out` on Settings also moved. They show in the diff images but are
not among the three most frequent pairs of that screen.

## For review

1. **Text is slightly dimmer app-wide.** Pure white became `#ECEDEE` on text. That follows from the
   rounding rule in `docs/conventions/colors.md` on `refactor/colors`, and it is the largest visible change. It is worth
   confirming that it is intended for text that was deliberately pure white.
2. **The hero progress bar went the other way.** It moved to pure white while text moved off white.
   If it should follow `foreground`, it is an element the change missed. The hero card is probably
   drawn by `modules/hero-carousel`; check its `Colors` copy first.
3. **Android's active tab pill changed color** (`#392C3B → #2F1C41`) on every screen. The new value is
   the primary tint over the surface. The old value does not appear in the TypeScript sources of
   `develop`.

## A defect the build found

The `refactor/colors` iOS release build did not compile. `plugins/withDownloadLiveActivity.ts` lists
the Swift files of the widget target explicitly. The refactor generated `Colors.swift` into
`targets/StreamyfinDownloadActivity/` and used `Colors` in `DownloadActivityWidget.swift`, but the
file was not in the list, so Xcode failed with `cannot find 'Colors' in scope`. Fixed in `648666ddd`
by adding the file to the list. The rule: the target must list every Swift file in its folder.

## Not covered

- **Apple TV and Android TV.** The TV palette changes are not compared. Maestro cannot drive tvOS, and
  the Android TV flows are not written.
- **The Seerr request sheet.** Its button creates a request on the server, so the flows never open it.
- **Screens that need other data:** the player, music now playing, downloads and live TV.
- **Native-only colors outside these screens.** A color a screen never shows in these flows is not
  compared.

## Evidence

The `before | after | diff` image of each changed screen is attached to the pull request, not
committed. They regenerate from the procedure in [../screenshot-comparison.md](../screenshot-comparison.md).
The Settings images mask the session token and the build SHA.
