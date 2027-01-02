# Expiring soon

Only what the code does not show at a glance. This is the list of what has expired or is about to, and the line on the
[overview](pantry.md) that leads to it. The rule is in `app/core/expiring.py`, the route is `app/api/v1/expiring.py`, and the
page `pages/Expiring.tsx`.

## Which days count

- **Everything that has expired, today, and the seven days after it.** On 2 January the 9th is in the list, and the 10th is
  not. The seven is `SOON_DAYS`, and nowhere else: the page gets it in `soon_days`.
- "Today" is the day in the [household](households.md#timezone). Dates are calendar days, so a change to summer time moves
  nothing.
- **The server says how many days are left**, because the browser never calculates with days.
- An opened pack counts with the date that it got when it was opened, which is its `expires_on`.
- What has no date is never in the list. An archived product is, as long as some of it is left.

## Rows and numbers

- **A row is a batch.** Milk with two dates has two rows, and each button takes from the packs of its own row. So this is not
  about the [order of use](stock.md#the-order-of-use).
- **The line counts rows, and not packs or products.** `count_urgent` counts for both the line and the list, so that they
  cannot differ. Use it for every other place that shows such a number.
- **The line is about the whole house.** So it is not there during a search or with a filter, where a number of the whole
  house would stand next to amounts of one location. It comes with the overview, and not in a request of its own, or the list
  would jump down when it arrives.

## Using, and undoing

- **The question is the one of the [product](stock.md#on-the-screen)**, `UsePacks`, with the same request ids and the same
  handling of a lost answer. It never chooses "Throw away" for somebody, also not for what has expired.
- **Nothing happens with one tap**, because people scroll through this list with a thumb.
- **The undo is about the last change of something that was in this list**, also of somebody else. The server finds it by the
  state from before the change, because the batch itself can be gone. So it is there after a lost answer, after closing the
  app, and when the list is empty. Like on the page of a product, it is there for the rest of the day.
- **When something else changed that product since, there is no button**, only what happened. Right after an action the undo
  waits for the page to load, because until then it would be about the change before.

## While it is open

- It loads again every five minutes and when somebody comes back, with `useKeepFresh`. So it also changes at midnight.
  A timer until midnight would be late on a device that was asleep.
- **What nobody asked for waits for a quiet moment.** `refresh` of `useLoad` shows what it found only when nobody touches the
  page or scrolls, and no question is open. Otherwise a row moves away under a finger. `reload` is for after an
  action, and shows it at once.
- **Such a refresh never moves the focus.** A row that goes to the other list at midnight keeps it. Only after an action, when
  what somebody pressed is gone, the focus goes to the undo.

## What later items can use

- **3.4 Expiry alerts:** take the batches with `is_urgent`, and "today" from `today_in` for each household by itself, because
  several households do not have the same day. A batch keeps its id when its date changes, when part of it is used, and when an
  undo brings it back. Opening a pack of several gives that one a new id. So remember the id together with the date, to
  announce nothing twice for the same reason, and let an undo not announce it again. Link to
  `/pantry/<household>/expiring`, which also works when the list is empty by then.
