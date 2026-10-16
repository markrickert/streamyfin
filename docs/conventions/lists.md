# Lists

Conventions for rendering lists, rows, and grids across platforms in Streamyfin.

Every rule here was learned from profiling or bug reports: unvirtualized feeds lagging
on app launch, cells re-rendering on parent updates, and focus disappearing on TV.

## Component selection per platform

| Platform | Primitive | Rationale |
| --- | --- | --- |
| **Mobile** | `FlashList` (v2) from `@shopify/flash-list` | Virtualized view recycling for 60fps scrolling with bounded memory. |
| **TV** | `FlatList` with `removeClippedSubviews={false}` | `FlashList` view recycling jumps or drops remote control focus. `FlatList` never reuses mounted views. |
| **Mobile Horizontal Rows** | `CardRow` from `@/components/cards/CardRow` | Standardized padding, snap intervals, skeletons, empty states, and memoized card layout. |
| **TV Horizontal Rows** | `TVHorizontalList` from `@/components/tv/TVHorizontalList` | TV focus management and styling. |

For pages that render on both mobile and TV, branch explicitly on `Platform.isTV`:

```typescript
{Platform.isTV ? (
  <FlatList
    data={items}
    renderItem={renderTVItem}
    keyExtractor={(item) => item.Id!}
    removeClippedSubviews={false}
  />
) : (
  <FlashList
    data={items}
    renderItem={renderItem}
    keyExtractor={(item) => item.Id!}
  />
)}
```

## Never use `ScrollView` + `.map()` over server data

Never map over server items inside a `ScrollView`. Rendering an unbounded list without
virtualization mounts every item, card, image, and text node into memory at once, causing
hitchy mount times, high memory usage, and dropped frames during navigation.

- Feeds (such as mobile `Home.tsx`) must use a vertical `FlashList`, with sections flattened into a single data array and the hero or banner as `ListHeaderComponent`.
- Horizontal carousels and lists must use `FlashList` or `CardRow`.
- The only acceptable use of `ScrollView` is for short, fixed-length client controls (e.g. a horizontal filter pill bar with static categories).

## Stable keys and `keyExtractor`

Every virtualized list must supply an explicit `keyExtractor` returning a stable string ID:

```typescript
keyExtractor={(item) => item.Id!}
```

- **Never use array index** as a key for server or dynamic items on mobile. Index keys confuse view recycling and defeat memoization when items reorder, filter, or paginate.
- If an item type might lack an ID in edge cases, fall back to a stable property (e.g. `StartPositionTicks ?? positionMs`) rather than index.

## Memoized cells and stable callbacks

Cells inside virtualized lists must be wrapped in `React.memo` (with a custom comparator if certain props like render-prop slots need to be ignored).

To prevent breaking cell memoization on list re-renders:
1. **Never pass inline arrow functions** to item press handlers:
   ```typescript
   // ❌ Bad: creates a new function reference for every item on every render
   renderItem={({ item }) => <Card item={item} onPress={() => handlePress(item.id)} />}

   // ✅ Good: pass a stable callback; the cell invokes onPress(item.id) internally
   renderItem={({ item }) => <Card card={item} onPress={handlePress} />}
   ```
2. **Stable handler signature**: Handlers should take the item ID directly:
   ```typescript
   const handlePress = useCallback((id: string) => {
     // navigate or handle action using id
   }, []);
   ```
3. **Item separators**: Stabilize `ItemSeparatorComponent` using `useMemo` or declare it outside the component if it does not depend on dynamic props.

## FlashList v2 rules

Streamyfin uses `@shopify/flash-list` v2:

1. **`estimatedItemSize` is removed.** Do not pass `estimatedItemSize` to `FlashList` in v2; TypeScript will reject it.
2. **Use `getItemType` for mixed lists.** Whenever a list renders more than one visual layout or component type (e.g. tracks vs albums, or section types on Home), provide `getItemType`:
   ```typescript
   <FlashList
     data={sections}
     getItemType={(item) => item.type}
     renderItem={renderSection}
   />
   ```
   This ensures FlashList only recycles views among items that share the same layout structure.
