# Performance

A performance claim needs numbers, measured before and after the change. Two tools, because
neither sees everything:

| Tool | What it sees | What it cannot see |
| --- | --- | --- |
| Reassure, in Jest | React work: how many commits an interaction causes and how long rendering takes | Native code: image decoding, shadows and offscreen passes, the frame rate, memory |
| Xcode Instruments on a real device | Frame rate, offscreen rendering, memory, CPU | Which component caused it |

The Apple TV HD (A1625: A8 chip, 2 GB RAM, 1080p at 1x) is the slowest hardware the app
supports, so device numbers come from it when you can.

## Reassure

```bash
bun run perf                                    # measure the current code
bun run perf --baseline -- --passWithNoTests    # measure a baseline to compare against
```

Measure the baseline on `develop`, switch to your branch, then measure again. The second
run writes the comparison to `.reassure/output.md`. CI does the same on every PR into
`develop` and posts the result as a comment (`perf.yml`, `perf-comment.yml`).

Scenarios are `*.perf-test.tsx` files beside the code they measure, or beside the logic a
screen uses when the screen is under `app/` (see [testing.md](testing.md)). Jest's default
match skips them, so `bun run test:unit` never runs them.

### What the numbers mean

- **Count** is the number of React commits during the scenario, for the whole tree. It is
  exact and repeatable, so a change in it is real. It is not the number of components that
  rendered: a commit that re-renders one card and one that re-renders the whole screen both
  count once.
- **Duration** is the time React spent rendering in those commits. That is where re-render
  scope shows: the same commits, rendering less, take less time. It moves a few percent
  between identical runs, so read a change within that range as noise.
- To show that only certain components re-render, write an ordinary Jest assertion next to
  the scenario. Reassure cannot.

### Writing a scenario

- Keep everything real that re-renders on the interaction you measure: the screen, its
  components, Jotai, React Query. Stub what reaches native code or another screen, with the
  same doubles the unit specs use (`test-utils/`).
- Answer requests through the Jellyfin API double (`makeApi`) and give each run a fresh
  `QueryClient`, so every run starts from the same cold cache.
- Fire events where the remote would: inside the pressable. A TV card's title is drawn
  outside it, and an event fired at the title skips the card's own focus state (learned
  fact `tv-card-title-outside-pressable`).
- Use fake timers with `doNotFake: ["performance"]`. React reads its render durations from
  `performance.now`, and faking it reads every duration as zero.
- Give a scenario that loads many pages its own Jest timeout. Reassure runs it eleven times.
- Below a few milliseconds, timer noise looks like a real change. Repeat the work inside
  one measurement until it takes longer than that.

## On the device

Use a Release build. A development build is several times slower and has a different
profile.

1. Build and install Release on the Apple TV:
   `bun run ios:tv -- --configuration Release --device`, or archive from Xcode.
2. Open Instruments and attach to the app on the device.
3. Walk the same route with the remote every time, so the before and after runs are
   comparable. The route for the TV Home and library work:
   1. Cold launch to Home and wait for the rows to load.
   2. Press right 8 times along the hero, then down once.
   3. Press right 8 times along each of the next two rows.
   4. Press back to the top, then open a movie library.
   5. Scroll down 15 pages of the grid, then back to the top.
   6. Leave Home idle for 5 minutes.
4. Record each measurement you need from the matching template:

| Template | Record |
| --- | --- |
| Animation Hitches, or Core Animation FPS | Frame rate and hitches during steps 2, 3 and 5 |
| Core Animation, Color Offscreen-Rendered option | Screenshot of a focused poster and a focused hero card |
| Allocations | Peak and steady memory over the route, and memory after step 5 |
| Time Profiler | CPU while idle (step 6), and the heaviest stacks during step 3 |

### The table in the PR

```markdown
| Measurement (Apple TV HD, Release) | Before | After |
| --- | --- | --- |
| Hitches, Home focus route (steps 2–3) | | |
| Hitches, library scroll (step 5) | | |
| Peak memory over the route | | |
| Memory after the deep scroll | | |
| Idle CPU on Home (step 6) | | |
| Offscreen-rendered focus glow | yes / no | yes / no |
```

Leave out a row your change cannot affect, rather than filling it with noise. Say which
tvOS version the device ran.
