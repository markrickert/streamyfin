# Color refactor: screenshot comparison on iOS, Android, Apple TV and Android TV

Run on 2026-11-22 for the `refactor/colors` branch, which moves every color onto the tokens of
`constants/Colors.ts` and regenerates the Kotlin, Swift and Tailwind copies. Procedure:
[../screenshot-comparison.md](../screenshot-comparison.md).

## Summary

- Nearly every screen changed on all four platforms. The common cause is one token: pure white text
  became `foreground`, `#ECEDEE`. Each screen moves by 0.2% to 4% of its pixels, none of it noise:
  the noise floor of two identical builds is 0.00% to 0.03%.
- The rest is the token rounding the refactor describes: the Seerr request and movie badges moved to
  `success` and `info`, several grays to `foregroundMuted`, `#9ca3af`.
- Things worth a look in review: the Home hero (its progress bar goes to pure white, its backdrop
  gradient turns lighter on both TV platforms), the selected tab pill on Android, Android TV and
  Apple TV, and the dark panel of the TV modal.
- Building the branch for iOS found a defect, fixed in `648666ddd`: the download widget did not
  compile.
- Not covered: the Seerr request sheet, and any title page, the player, downloads and live TV.

The first run of the tool reported five changed screens per phone, because `pixelmatch` ignores a
small even shift such as white to `#ECEDEE` across a screen's text. `compare.ts` now also counts the
pixels whose color moved by 12 or more per channel, against its own noise floor, and the numbers below
use both. See [How a screen is judged](../screenshot-comparison.md#reading-the-table).

## Setup

| | |
| --- | --- |
| Before | `develop` at `68af07d44` |
| After | `refactor/colors` at `fb57c8d83`, plus the widget source fix `648666ddd` applied before building |
| iOS | iPhone 17 Pro simulator, iOS 26.1, release build, status bar overridden except the clock (masked) |
| Android | `Pixel_10` emulator, Android 16 (API 36), 1080x2424, release build, SystemUI demo mode |
| Apple TV | Apple TV 4K (3rd generation) simulator, tvOS 26.1, 3840x2160, release build |
| Android TV | `AndroidTV_API36` emulator, 1920x1080, release build, started with `-gpu host` |
| Data | A throwaway Jellyfin account on a server with frozen content, and for the phones a Seerr server with a matching user |
| Runs per platform | `before` and `noise` (a second run of the same build), then `after` |

Both refs branch from the same `develop` commit, so the diff between the builds is the refactor and
nothing else. The Library screen of both TV platforms shows random backdrop art, so its rows are
masked and the screen is judged on the tab bar only.

One title (Alibi) was played for two seconds while a TV flow was being written: Center on a Home
card starts playback on TV. The server marked it as played. It was set back to unplayed through the
API before any capture, and Continue Watching was not affected (46 items before and after).

## Results

Shifted is the share of pixels whose color moved by 12 or more per channel. Floor is the same measure
between two runs of the `before` build. A screen is `changed` when its shift or its drift clears twice
the floor and 0.02% (0.05% for drift).

### iOS

| Screen | Shifted | Floor | Main color shifts |
| --- | --- | --- | --- |
| 10-seerr-discover | 3.23% | 0.00% | `#FFFFFF → #ECEDEE`, `#16A34A → #22C55E`, `#2259D6 → #3B82F6` |
| 12-seerr-detail | 2.26% | 0.00% | `#FFFFFF → #ECEDEE`, `#131313 → #000000` |
| 11-seerr-search | 2.01% | 0.00% | `#FFFFFF → #ECEDEE`, `#16A34A → #22C55E`, `#235BD6 → #3B82F6` |
| 05-settings | 1.67% | 0.00% | `#9899A1 → #9CA3AF`, `#FFFFFF → #ECEDEE`, `#8E8D91 → #9CA3AF` |
| 09-item-details | 1.55% | 0.00% | `#FFFFFF → #ECEDEE`, `#5B5C5E → #4E5258` |
| 08-library-music | 1.50% | 0.00% | `#FFFFFF → #ECEDEE`, `#A3A3A3 → #9CA3AF` |
| 07-library-movies | 1.49% | 0.00% | `#FFFFFF → #ECEDEE`, `#A3A3A3 → #9CA3AF` |
| 01-home | 0.95% | 0.00% | `#FFFFFF → #ECEDEE`, `#EDEEEE → #FFFFFF` |
| 03-libraries | 0.64% | 0.00% | `#FFFFFF → #ECEDEE` |
| 04-more | 0.21% | 0.00% | `#FFFFFF → #ECEDEE`, `#8E8D91 → #9CA3AF`, `#5A5960 → #737373` |
| 02-search, 06-sessions | 0.00% to 0.01% | 0.00% | unchanged |
| 00-intro, 00-login | 3.93%, 0.72% | n/a | `#FFFFFF → #ECEDEE` |

### Android

| Screen | Shifted | Floor | Main color shifts |
| --- | --- | --- | --- |
| 10-seerr-discover | 2.89% | 0.01% | `#FFFFFF → #ECEDEE`, `#16A34A → #22C55E`, `#392C3B → #2F1C41` |
| 11-seerr-search | 2.57% | 0.02% | `#FFFFFF → #ECEDEE`, `#16A34A → #22C55E`, `#392C3B → #2F1C41` |
| 12-seerr-detail | 2.53% | 0.02% | `#FFFFFF → #ECEDEE`, `#392C3B → #2F1C41`, `#131313 → #000000` |
| 01-home | 2.44% | 0.03% | `#392C3B → #2F1C41`, `#FFFFFF → #ECEDEE`, `#EDF0EF → #FFFFFF` |
| 05-settings | 2.27% | 0.03% | `#392C3B → #2F1C41`, `#9899A1 → #9CA3AF`, `#FFFFFF → #ECEDEE` |
| 07-library-movies | 2.01% | 0.02% | `#FFFFFF → #ECEDEE`, `#392C3B → #2F1C41`, `#A3A3A3 → #9CA3AF` |
| 08-library-music | 1.97% | 0.02% | `#FFFFFF → #ECEDEE`, `#392C3B → #2F1C41` |
| 09-item-details | 1.95% | 0.03% | `#FFFFFF → #ECEDEE`, `#392C3B → #2F1C41` |
| 03-libraries | 1.00% | 0.03% | `#FFFFFF → #ECEDEE`, `#392C3B → #2F1C41` |
| 04-more | 0.68% | 0.03% | `#392C3B → #2F1C41`, `#FFFFFF → #ECEDEE` |
| 06-sessions | 0.47% | 0.02% | `#392C3B → #2F1C41` |
| 02-search | 0.45% | 0.03% | `#392C3B → #2F1C41` |
| 00-intro, 00-login | 3.98%, 1.26% | n/a | `#FFFFFF → #ECEDEE` |

### Apple TV

| Screen | Shifted | Floor | Main color shifts |
| --- | --- | --- | --- |
| 06-library-movies | 1.35% | 0.00% | `#FFFFFF → #ECEDEE`, `#5A5A5A → #4A4A4A`, `#EEEEEE → #D9D9D9` |
| 01-home | 1.20% | 0.00% | `#FFFFFF → #ECEDEE`, `#214D2E → #265935` |
| 03-favorites | 0.56% | 0.00% | `#FFFFFF → #ECEDEE`, `#FEFAF4 → #FDF2E2` |
| 05-settings | 0.51% | 0.00% | `#FFFFFF → #ECEDEE`, `#4B5563 → #404040` |
| 07-settings-modal | 0.43% | 0.00% | `#343434 → #282828`, `#FFFFFF → #ECEDEE`, `#252A31 → #202020` |
| 04-library | 0.04% | 0.00% | `#FFFFFF → #ECEDEE` (the tab bar; the rows are masked) |
| 02-search | 0.04% | 0.00% | `#FFFFFF → #ECEDEE` |

### Android TV

| Screen | Shifted | Floor | Main color shifts |
| --- | --- | --- | --- |
| 01-home | 1.12% | 0.00% | `#FFFFFF → #ECEDEE`, `#1F482C → #245433` |
| 06-library-movies | 1.09% | 0.00% | `#F2F2F2 → #CCCCCC`, `#FFFFFF → #ECEDEE`, `#B3B3B3 → #CCCCCC` |
| 03-favorites | 1.03% | 0.00% | `#F2F2F2 → #CCCCCC`, `#FFFFFF → #ECEDEE` |
| 05-settings | 0.73% | 0.00% | `#F2F2F2 → #CCCCCC`, `#FFFFFF → #ECEDEE`, `#4B5563 → #404040` |
| 02-search | 0.42% | 0.00% | `#F2F2F2 → #CCCCCC`, `#B3B3B3 → #CCCCCC` |
| 04-library | 0.39% | 0.00% | `#F2F2F2 → #CCCCCC` (the tab bar; the rows are masked) |
| 07-settings-modal | 0.20% | 0.00% | `#252A31 → #202020`, `#FFFFFF → #ECEDEE` |

## What the shifts are

Where a shift lands was found by locating its pixels in one screenshot.

| Before | After | Token on `refactor/colors` | Where |
| --- | --- | --- | --- |
| `#FFFFFF` | `#ECEDEE` | `foreground` | Body and title text, on every platform and nearly every screen |
| `#16A34A` | `#22C55E` | `success` | The green request badge on Seerr posters |
| `#2259D6`, `#235BD6` | `#3B82F6` | `info` | The blue movie badge on Seerr posters |
| `#9899A1`, `#8E8D91`, `#A3A3A3` | `#9CA3AF` | `foregroundMuted` | Secondary text: poster years and subtitles, Settings captions |
| `#392C3B` | `#2F1C41` | `primarySubtle` (20% `primary`) over `surface` | Android phone only: the active tab pill, on every screen |
| `#F2F2F2` | `#CCCCCC` | not located | Android TV only: the selected tab pill |
| `#EDF0EF`, `#EDEEEE` | `#FFFFFF` | `white` | Phone Home: a one-pixel line across the hero card, its progress bar |
| `#214D2E` to `#1F482C` | `#265935` to `#245433` | not located | TV Home: the hero backdrop gradient, lighter green |
| `#343434`, `#252A31` | `#282828`, `#202020` | not located | TV modal panel and its rows |
| `#4B5563` | `#404040` | not located | TV Settings, a gray control surface |

## For review

1. **Text is slightly dimmer app-wide.** Pure white became `#ECEDEE` on text. That follows from the
   rounding rule in `docs/conventions/colors.md` on `refactor/colors`, and it is the largest visible
   change. It is worth confirming that it is intended for text that was deliberately pure white.
2. **The hero progress bar went the other way on phones.** It moved to pure white while text moved off
   white. If it should follow `foreground`, it is an element the change missed. The hero card is
   probably drawn by `modules/hero-carousel`; check its `Colors` copy first.
3. **The selected tab pill changed on three platforms.** Android phone `#392C3B → #2F1C41` (the new
   value is the primary tint over the surface), Android TV `#F2F2F2 → #CCCCCC`, and on Apple TV the
   pill and its label are among the `#FFFFFF → #ECEDEE` shifts of the Library screen, whose content
   is masked. The old Android value does not appear in the TypeScript sources of `develop`.
4. **TV Home hero backdrop turned lighter green** on both TV platforms, a gradient that the sources
   of `develop` do not name either. The shifted colors are in `01-home`.
5. **The TV modal panel is darker** (`#343434 → #282828`). It is the panel backing the plan expected
   to move; confirm the new value is the intended surface.

## A defect the build found

The `refactor/colors` iOS release build did not compile. `plugins/withDownloadLiveActivity.ts` lists
the Swift files of the widget target explicitly. The refactor generated `Colors.swift` into
`targets/StreamyfinDownloadActivity/` and used `Colors` in `DownloadActivityWidget.swift`, but the
file was not in the list, so Xcode failed with `cannot find 'Colors' in scope`. Fixed in `648666ddd`
by adding the file to the list. The rule: the target must list every Swift file in its folder.

## Not covered

- **The Seerr request sheet.** Its button creates a request on the server, so the flows never open it.
- **Seerr on TV, and title pages on TV.** The TV flows open no title: Center on a card starts playback.
- **Screens that need other data:** the player, music now playing, downloads and live TV.
- **Native-only colors outside these screens.** A color a screen never shows in these flows is not
  compared.

## Evidence

The `before | after | diff` image of each changed screen is attached to the pull request, not
committed. They regenerate from the procedure in [../screenshot-comparison.md](../screenshot-comparison.md).
The phone Settings images mask the session token and the build SHA.
