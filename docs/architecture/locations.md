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

It deletes the row, and there is no archive. **Batches (2.3) must not disappear with it.** What 2.3 has to do:

- **Point at the location with a nullable `location_id` and `ondelete="SET NULL"`**, with an index. The batch
  then stays, without a location. `CASCADE` would delete the food.
- **Keep showing a batch without a location**, and say in the question before removing how many batches lose
  theirs.
- **Lock in this order: household, location, batch.** That goes for adding a batch, for moving one, and for
  `delete_location`:
  1. The household with `with_for_update(read=True, key_share=True)`, and a 404 when it is gone. Moving and removing
     add no row, but need it too. Deleting the household also takes its locations and batches, in an order that
     Postgres chooses, and is a deadlock with whoever holds one of them without this.
  2. The location, looked for by its id and its household, and a 404 when it is gone. For adding and moving with
     `with_for_update(read=True, key_share=True)`, and for removing with `with_for_update()`.
  3. The batches, by id. Removing locks all those in the location before it deletes. Left to `SET NULL`, Postgres
     takes them in any order, which is a deadlock with somebody who uses several at once. None can be added in
     between, because that waits for the location.
- Add these pairs to `tests/test_location_races.py`, and each of them against deleting the household.
