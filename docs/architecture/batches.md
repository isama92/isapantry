# Batches

Only what the code does not show at a glance. A batch is a number of packs of one product that share a date
and a place. The screen says "packs", because nobody calls it a batch at home.

- **Two batches are never joined**, also when everything about them is the same. Somebody who adds the same
  milk twice sees two rows. Joining would have to guess which one a person means to correct afterwards.
- **The household, the product and the location always belong together**, because both foreign keys include
  the household. The API looks them up as well, to answer 404 instead of an error.
- **A batch is never empty.** The quantity is more than zero, so what is used up is deleted.
- **The date may be in the past**, because somebody can find old food at the back of a cupboard.
- **They are in the [order of use](stock.md#the-order-of-use)**, with a started pack first.
- **The date that the form suggests comes from the server**, which knows what today is in the household. It is a
  suggestion in the form and nothing saves it unseen.
- **A change only sends what changed.** A new quantity comes with the one that was on the screen, in
  `quantity_was`. When somebody took or opened a pack in the meantime the answer is 409, because "2 instead of 3"
  is wrong by then. Opening sends it too, because the question says which pack it is. A date or a place has no such
  check, and there the last one counts.

## Opening a pack

Optional, and only useful for what keeps shorter once opened. It marks the pack and changes its date.

- **It splits one pack off**, with its own date and the same location. The rest keeps its date, and the total never
  changes. When the batch is one pack or less, the batch itself becomes the opened one.
- **A pack that is not full is opened first.** Of 2.5 packs, that is the one at 50%, because somebody has been in it
  already. It follows that the closed rest is always a number of full packs.
- **An opened batch is one pack at most**, which a check in the database promises. So "opened" says something
  about one pack, and there can be several opened batches of one product.
- **The suggested date** is today plus the days that the product keeps once opened, and never later than the date
  that the pack has already. Without that setting it is that date. A person may still choose any date or
  none, also a later one.
- **`opened_on` is the day in the household**, and not a moment, for the same reason as an expiry date.
- **Taking it back** is done by [undoing](stock.md#undo) it, as long as nothing else changed. Then the pack also goes back to
  the others, with its old date. After that there is a tick on the page of the packs. It only takes the mark away.
- **The page does not open a pack while the form has changes that are not saved.** It says so, and never
  saves or drops them by itself.

## Locks

A change of a batch is a change of the stock of its product. [stock.md](stock.md#locks) has the locks, and how it
is recorded.

## What later items have to do with it

- **2.5 Pantry overview:** an opened pack counts in the total for what is left in it, like any other. A
  total of 2.5 can be three batches, so "two packs and one at 50%" is only right for one batch. With several packs
  that are not full, say how many there are. Show archived products that still have stock. `in_stock` in the list of
  products is as far as that list goes now.
- **2.6 Expiring soon:** nothing special. `expires_on` of an opened pack is already its shorter date, so
  never work it out again from `opened_on`. Show that it is opened, because that explains the date.
