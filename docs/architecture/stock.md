# Using stock, and its history

Only what the code does not show at a glance. What a [batch](batches.md) is has a page of its own. The rules are in
`app/core/stock.py`.

## The order of use

1. **A started pack goes first, also when a closed one expires earlier.** That is one that is marked as opened, and also one
   that is only partly there: somebody has been in it, whether they said so or not.
2. After that by date, and without a date last. Among started packs too.
3. On the same day, one that is marked as opened, and then the one that was added first.

- `in_order_of_use` decides it for the page and for using, so the first row is always what goes first.
- **A batch of 2.5 has a started pack and two closed ones.** It is at the top because of the first. Once that is used, the
  other two wait for their date like any others.
- **Using part of a pack does not mark it as opened** and changes no date. Opening is there for who wants that.

## Using and throwing away

- **The main button takes one real pack**: what is left of the started one, or else a full one. It never takes half of a
  closed pack to make up for the started one, because nobody in a kitchen means that. So it sends the batch along, with
  the quantity that was on the screen.
- **Without a batch, an amount goes on in the next one**, in one transaction. With a batch it is only that one, and a 409
  when its quantity has changed.
- **More than there is gives a 409**, with how much there is in `available`.
- **Every request has a `request_id`** that the browser makes up. The same one twice changes something once and gets the
  same answer. So somebody can press again after a lost connection, and the browser then has to send the same id.
- **Throwing away is a kind of its own**, for when somebody wants to know what is wasted.

## The history

- **Every change of a batch is recorded**, in the same transaction: adding, using, throwing away, correcting, another date or
  place, opening and removing. The last ones are no use of stock, but without them the last change could not be undone.
  Nothing is recorded when nothing is different.
- **`batch_states` has each batch right before and right after the change.** `record` compares what is in the database, so a
  new way to change stock cannot forget a field. Amounts are not stored twice: they follow from the states.
- **A correction is a new quantity on "Change packs"**, and not a use.
- Members see who did something by name, also somebody who left since. Nothing of it goes to the audit log, and it all goes
  away with the household.
- The moment is in the timezone of the household, so the browser cuts the day out of the text.
- Stock from before this feature has no history, and nothing to undo until the next change.

## Undo

- **It takes back the last change of a product that was not undone yet**, whoever made it. Everybody in the household may
  change the stock, so also this. It can go on with the one before, from the history. The page of the product only
  offers the newest.
- **When something else changed the same product since, the answer is a 409.** Another product does not count.
- **Each batch goes back to its state before**: the quantity, the date, the location and the mark of an opened pack. One that
  was used up comes back with its old id, because older changes know it by that.
- **Undoing twice undoes once**, and both get the same answer.
- It stays in the history, with who undid it. It is no change of its own, and there is no redo.
- **A location that was removed does not come back.** Its foreign key empties it in the states as well.
- **An archived product can be used and undone**, because its food is still in the house. Only adding is refused.

## On the screen

- **The last change stays on the page of the product for the rest of that day**, with its undo. It is no toast, because
  that goes away. It comes from the server, so it is also there after removing the last packs on another page,
  and for somebody else in the household.
- **After a lost answer the same button sends the very same request again**, with the same id. That ends once the
  page has loaded what is there, because then it shows whether it worked.
- **Anything else after a lost answer first loads what is there**: another amount, another button, or cancelling. Until
  then nothing can be used. A typed amount has no batch and no quantity that the server could compare, so
  it would come on top of the one before.
- **A percentage stands by itself only when it is about one pack.** For a row with more, every choice says what is left
  of the whole row.

## Locks

Every change calls `hold_for_change`, then `lock_stock`, and ends with `record`. So it holds these, in this order:

1. **The user**, with `FOR KEY SHARE`. The record points at them, which takes that lock anyway, only too late: an admin who
   gives somebody another address and disables them holds the user, and then waits for the household.
2. **The household**, with `FOR SHARE`. Any number of changes can have that at once. Removing a location takes
   `lock_household`, so it waits for them and they wait for it. That also replaces locking the location, which
   opening a pack could not do in a fixed order. `key_share=True` is not enough here, because it does not wait for `lock_household`.
3. **The product**, with `FOR NO KEY UPDATE`. It stands for all its batches, which are not locked themselves: one that is used
   up is gone, and two people who undo that would not wait for each other. It also keeps somebody from archiving it
   while another one adds to it.

- **So within a product the ids are in the order of the changes**, and the highest one is the last.
- Read the batches only after the product is locked.
- One change is about one product. For several in one transaction, lock the products by id.
- `tests/test_batch_races.py` and `tests/test_stock_change_races.py` run the pairs.

## What later items can use

- **2.5 Pantry overview:** nothing of the history is needed for a total. `in_order_of_use` gives the same first pack as the
  page of the product.
- **2.7 Shopping list:** a product that is used up has no batches, so start from the products and not from the batches. An
  undo can take a product off the list again, so never remember that it dropped below its minimum.
- **3.2 Scanning:** `POST /stock-changes` is the whole of the Use mode. Read the stock first and send the first batch along, as
  the main button does, or scanning an empty pack takes half of a closed one. Every scan has a `request_id` of its own,
  because two scans of the same barcode are two packs.
- **5.1 Import from an order email:** add each line with `lock_stock` and `record`, in the order of the product ids, or the
  history has a gap and undo gives a wrong total. Each line can then be undone by itself. `request_id` can recognise a
  line that two people confirm at the same time.
