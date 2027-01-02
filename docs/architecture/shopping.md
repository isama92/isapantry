# The shopping list

Only what the code does not show at a glance. The rules are in `app/core/shopping.py`, the routes in
`app/api/v1/shopping_list.py`, and the page is `pages/ShoppingList.tsx` with `components/shopping/`.

## What is on it

- **A product that is below its minimum, and not one that is at it.** With a minimum of 2, 1.99 is on the list and 2 is not.
  Postgres compares the exact decimals. A product without a minimum never appears by itself.
- **That is never stored.** It follows from the stock every time somebody looks, so using, undoing, correcting, another
  minimum, archiving and bringing back are all right at once. `shopping_items` only has what people did by hand.
- **How many to buy is in whole packs, rounded up.** A minimum of 4 with 1.5 in the house is 3.
- **By hand anything can be added**, also what is not a product. The code calls that a thing. Such a name that a product has,
  without looking at case and accents, becomes that product. An archived one does not count for that. The same thing twice
  is one row in the same way.
- **A product is there once.** Added by hand and below its minimum is the larger of the two amounts, and not both together.
- An archived product is never there, and archiving forgets what people did with it on the list.
- At most 200 things per household. Of products there is never more than one row each, so those have no limit.

## Ticks

- **Ticked means "in the basket", and never changes the stock.** A product leaves the list when its packs are added.
- **Nothing is taken away when that happens.** `asked_after` and `ticked_after` hold the id of the last change of the stock at
  that moment, and zero is before any change. Packs that were added with a higher id count, unless that was undone. So
  undoing "Add packs" brings the row back with its tick and its amount, without any code for it. This works because the
  ids of a product are [in the order of its changes](stock.md#locks).
- **Correcting or removing those same packs counts only in the first hour**, because then fewer were bought. Later it makes up
  for use that nobody wrote down, and what somebody asked for never comes back because of that. What was in the house
  before never counts. Below a minimum this makes no difference, because that follows the stock. It is an hour and not a
  day, because Postgres works out the list, and a day would need the timezone of the household there.
- **A later recount upwards does not count either.** It can make up for an earlier one downwards, and then the list would
  hide something that nobody bought. A row that stays can be taken off by hand.
- **One thing that this gets wrong:** when only a part was bought, and after that hour somebody removes those packs and adds
  them again, they count twice. So the rest can be off the list too early. Correcting them has no such problem.
- **Fewer packs than were needed** leave the rest on the list, without the tick. Added by hand without an amount, the first
  packs are enough.
- **An old tick never hides something.** When a product drops below its minimum its tick goes, in `record` and
  `update_product`. In `undo` it goes whenever packs are taken away, also below the minimum already. A tick from before
  the change that is undone stays, because it was about the stock that is back. Anything new that changes the stock
  without `record`, or the minimum without that route, has to call `drop_tick` too.
- **A thing stays until somebody clears it.** The request has the ids that the question named, and only takes what still
  has its tick.

## Two people at once

- A route holds the household, and then locks the product, in the [order of every change](stock.md#locks). The row in
  `shopping_items` comes last, and needs no lock of its own for a product.
- **Adding by name takes `lock_household`**, because it has to see that nobody else adds the same name, and for the limit.
- `update_product` holds the household before the product, because deleting a household also needs what is on the list.
- `tests/test_shopping_races.py` runs the pairs.
- **`on_the_list` works out the added packs once, in a subquery.** In the place of each use Postgres planned it eight times,
  and compiling that took longer than running it. With 2000 products, 100,000 changes and 300 added by hand, the two
  queries took about 48 ms on a development machine.

## On the screen

- **A tick shows at once, and is saved after that.** `useTicks` keeps it until a list arrives that was asked for after the
  answer. A list from before that, or one that is late, never takes it back. `nextMoment` says which came first.
- **Requests about one row go one at a time, and only the last wish counts.** `latestWins` does that, or a tick could arrive
  after the untick that came later.
- **A save that gets no answer fails after 20 seconds.** Without that, one that got lost would hold up every later tap on
  that row.
- **After four seconds the row says "Not saved yet". When it failed, the tick goes away and the row says so.**
- **A row only moves to the basket when the list loads again**, which waits for a
  [quiet moment](expiring.md#while-it-is-open). With a keyboard, the focus then goes on with the next row.
- **It loads again every 15 seconds**, and not while the page is hidden. It waits for a slow answer, and gives up on one that
  does not come. When such a refresh fails the list stays and nothing is said, because the next one is soon.
- **The field is empty at once after adding, and keeps the focus**, so that the keyboard of a phone stays. Under it is what was added,
  with how many, which follows the list when the pencil or the other phone changes it. Choosing what is on the list already shows that line and changes nothing but the tick.
- **On the last one, the minus in that line is a bin**, and takes it off the list. For a product below its minimum it stops at what
  the minimum needs, and the line says why. Taking that off would need a "not this time" that somebody has to
  remember later. The pencil has the way to another minimum.
- This is not for a phone without a connection. What is on the screen stays there, but nothing can be saved.

## What later items can use

- **2.8 Quick add:** `POST /shopping-list` takes a `product_id` or a `name`. Packs that are added in any way take a product off the
  list by themselves, as long as they go through `record`.
- **4.3 Shop from the list:** each row with a `product_id` can have a link, and `quantity` is already in whole packs. A row with a
  `thing_id` never has one. Opening a link ticks nothing off, so use the tick that is here. Null is "no amount", and not one.
- **5.1 Import from an order email:** the packs of a confirmed line take the product off the list, and undoing the line brings it back.
  An order says nothing about things, so leave them alone.
