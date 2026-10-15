# A TV Card's Title Is Outside Its Pressable

**Date**: 2026-10-15
**Category**: testing
**Key files**: `components/tv/TVPosterCard.tsx`, `components/home/Home.tv.test.tsx`, `components/home/Home.tv.perf-test.tsx`

## Detail

`TVPosterCard` draws its title and subtitle below the poster, outside the
`Pressable` that owns `onPress`, `onFocus` and `onBlur`. A React Native
Testing Library event fired at the title (`fireEvent(getByText(name),
"focus")`) walks up the tree and stops at the first element carrying the
handler. That is the `TVPosterCard` element itself, whose own `onPress` and
`onFocus` props are the row's handlers. Those take the card's item, so they
run with the event object instead, and the card's own focus state never
changes.

Fire events at something inside the pressable instead. The server image
double in `test-utils/serverImage.tsx` gives each image a testID built from
its URL, so a card's artwork is
`getByTestId(new RegExp(`/Items/${id}/Images/(?!Backdrop)`))`. Hero cards
draw no text at all, so they are only reachable that way.

## Symptom pattern

A test presses a card and the router gets `/items/undefined`, or a long
press reaches `showItemActions` with no item. Or a focus test counts no
re-render of the focused card. A perf scenario that focuses titles also
measures less than a real focus move does.
