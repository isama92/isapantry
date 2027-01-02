# Locations

Only what the code does not show at a glance. A location is a place where a household keeps food, such as
the fridge. It has a name and nothing else, and every member may add, rename and remove them.

- **A new household starts with three**, in the same transaction: fridge, freezer and cupboard. After that
  they are ordinary rows, and all of them can go. Households from before this feature got none.
- **Their names are in the language on the screen of whoever creates the household**, which the form sends
  along. The one of the account is empty for somebody who never chose, while the browser may still show
  Italian to them. A new language also needs its names in `FIRST_LOCATIONS`.
- **They stay in the order in which they were added.** So a new one always appears at the bottom, right above
  the field to add the next one, and a new name does not move anything.
- **The name follows the same rules as that of a [product](products.md#names)**, and shares the code:
  `UniqueName` in the schema, `app/db/names.py` for the index, and `app/api/names.py` for the answer.
- There is no limit to how many there are, and the list has no pages. Nobody has hundreds.

## Removing

It deletes the row, and there is no archive. **The batches in it stay, without a location**, and the question
before removing says how many those are. The list has that number in `batch_count`. It reads the list again when
somebody opens a location, and it can still be a little out of date.

- `SET NULL (location_id)` in the foreign key does it. Without the column in brackets Postgres would also empty the
  household of the batch.
- **`delete_location` locks the household**, and not the location or the batches. Every change to the stock holds
  the household too, so nothing moves in or out in the meantime. Why it is not an order of locks
  is in [batches.md](batches.md#locks).
