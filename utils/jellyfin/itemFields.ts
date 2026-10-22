import { ItemFields } from "@jellyfin/sdk/lib/generated-client/models";

// The detail page leaves out the heavy stream fields. `useItemQuery` keys its
// query on the fields it asks for, so a poster card that hands the page an
// item must write it under the key built from this same list.
export const ITEM_PAGE_EXCLUDED_FIELDS: ItemFields[] = [
  ItemFields.MediaSources,
  ItemFields.MediaSourceCount,
  ItemFields.MediaStreams,
];

export const itemPageQueryKey = (itemId: string) => [
  "item",
  itemId,
  Object.values(ItemFields).filter(
    (field) => !ITEM_PAGE_EXCLUDED_FIELDS.includes(field),
  ),
];
