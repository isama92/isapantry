# Pantry overview

Only what the code does not show at a glance. This is the page behind the tab, with everything in the house. The route
is `app/api/v1/pantry.py`, and the page `components/pantry/PantryList.tsx`. It is the only list of products, apart from
the one of what is archived.

## What a row says

- **The total is exact, and every pack that is not full is named.** 2 packs, one at 50% and one at 25% are 2.75, but "2 packs
  and one at 75%" is a pack that does not exist. So the API sends `parts` next to `quantity`, and `showTotal` writes both
  down. An opened pack that is still full is a full one.
- **The date is the earliest of any pack.** That can be another pack than the one that is used first, because a
  [started pack goes first](stock.md#the-order-of-use). The overview warns about food, and the page of the product says what to take.
- What has expired has an icon and a word besides the colour. "Today" comes along with the page, in the
  [timezone of the household](households.md#timezone).
- **Every place is named, and not how much is where.** That is on the page of the product.
- **There is no button to use a pack**, because somebody who scrolls with a thumb would hit it.

## The filter

- **With a location chosen, the amount and the date are of that location.** The text above the list says so, and the row
  says where the rest is. `locations` always has all of them.
- **"No location" is a choice too**, because removing a location leaves its packs without one.
- **The title follows what was loaded**, and not what was just chosen. Otherwise the amounts of the whole house would stand
  under "Fridge" for a moment. Without the names of the locations it shows no rows of one, for the same reason.
- When somebody removes the chosen location, the API answers 404 and the page goes back to everything.

## What is not there

- **A product without batches is hidden**, whether it is used up or was never bought. "Not in the house" shows those.
- **A search looks at them too**, or somebody would make the same product again. In a location or in "Not in the house" it
  stays there, and a button leads to what it finds elsewhere. `in_total` and `out_total` are for that: they follow the
  search, and ignore the filter.
- **Only when nothing matches anywhere it offers to add it**, with the name filled in. Archived products count as a match,
  because their names are taken.
- **An archived product is there as long as some of it is left**, with "(archived)". After that it is only in the archive.
  `archived_total` counts all of them, because it leads to that list.
- **A new product opens its own page** and not the overview, where it would be hidden.

## Coming back

The search, the filter and the page are in the state of the history, as for every list with `usePagedSearch`. `useKeepPlace` remembers how far down somebody was and which row they opened. It only works after the
rows are there, which is why the browser cannot do it.

A tap on the tab while the overview is open starts over, without the search and the filter.

## Speed

The number of queries is the same for any number of products. With 3000 products and 6750 batches in one household, a page
took about 35 ms on a development machine, so there is no index for it. The names are
[sorted without their accents](products.md#search), in an order that does not depend on the database or the language.

## What later items can use

- **2.6 Expiring soon:** it is about batches and not about products, so do not build it on this list. `today_in` and the warning
  in `PantryRow` are the same.
- **2.7 Shopping list:** `quantity` is the exact total to compare with the minimum, and null is nothing. Compare in the database,
  because this list comes in pages. Leave out what is archived.
- **2.8 Quick add:** the form for a new product takes a name from the state of the link, as the offer after a search does. "Add"
  at the bottom of the page is where the buttons can go.
