# Products

Only what the code does not show at a glance. A product is what you buy. What is in the house is a
[batch](batches.md).

## Names

- **A name is there once in a household**, whatever its case, archived products included. The unique index
  `uq_products_name` decides, which comes from `app/db/names.py`. It names its collation, because `lower()` leaves "È" alone in a database
  with the locale C.
- "Caffe" and "Caffè" are two names, because in some languages an accent makes another word. The schema
  does join an accent that is a character of its own with its letter, or one name could be there twice.
- When an archived product has the name, the 409 has its id in `archived_product_id`, and the form offers
  to bring it back.
- **A new name locks the household.** Two products that take over each other's name at the same moment would
  otherwise wait for each other forever.

## Search

It finds a part of a name, and ignores case and accents. Postgres takes the accents off with `normalize`
and drops them. That needs no extension, because `unaccent` can need a superuser, and production may use a
shared Postgres. It reads every product of the household, which is fine for as many as a household has. A letter
that is not made of a letter and an accent, such as "ø", is only found as it is.

## Amounts

- **The size of a pack and the minimum stock are more than zero, less than 100,000, and have at most two
  decimals.** Two is enough for a percentage of a pack. With three, "1.000" would be saved as one, while it is a
  thousand in Italian and Dutch.
- **There are two shelf lives**, from the day of buying and from the day of opening a pack. Both only suggest a
  date, and a new number changes no batch that is there.
- No minimum is null. Zero is refused, because it would mean the same.
- The size of a pack has a label from a fixed list. That is not a unit of stock, so it is not in `units`.
- The minimum stock is counted in the unit in `minimum_stock_unit`. There is only "pack", so neither the API
  nor the interface mentions it. 6.2 adds rows, and has to let people choose.
- The migration adds "pack". The tests create the tables from the models, and there an event of the table does
  it. A new unit has to be added in both.

## Archiving

Nothing deletes a product, except deleting the household. An archived one is not in the list, but the list says
how many there are, also for a search.

- **Its batches stay**, because the food is still in the house. So the page asks first when there are any, and
  the API does not. Its own page keeps showing them, and they can be changed and removed.
- **Nobody adds to an archived product.** The API refuses it with a 409.

What later items have to do with it:

- **2.5 Pantry overview:** keep showing what is left of an archived product.
- **2.7 Shopping list:** an archived product never appears by itself, whatever its minimum is. Leave it
  out in the query, and keep the minimum for when it is back.
