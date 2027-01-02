# Households

Only what the code does not show at a glance.

**Nothing creates a household automatically.** Not a new user, not `cli init`. Being in none is a
normal state with its own page, and so is being in several. Only the development seed adds them.

**A new household gets its first [locations](locations.md)**, and nothing else.

## Who sees what

Everything in the pantry belongs to a household, so every feature asks one of these questions:

| Question                            | Answer                                                |
| ----------------------------------- | ----------------------------------------------------- |
| Which households may this user see? | `visible_household_ids(user_id)`, for use in `.in_()` |
| May this user see this household?   | `MyHousehold` as a parameter of the route             |
| Is this user its owner?             | `OwnedHousehold`, or `access.is_owner`                |

- The routes take the household from `household_id` in the path.
- **Somebody who is not in a household gets the same 404 as for one that does not exist.** A member
  who is not allowed to do something gets a 403.
- **An app admin is no exception.** They manage users, and see only the households they are in.
- Members see each other's names and never an email address. In the [history](stock.md#the-history) also the name of somebody
  who left.
- Disabled users keep their place but are not shown or counted. They are back when they are enabled.

There are two roles. A member may do everything in the pantry. Only the owner changes the name and the
timezone, invites, removes, transfers and deletes. The role is a plain string, so a new one needs no
migration, and a role that the code does not know has the rights of a member.

## The current household

Somebody in several households looks at one at a time. The pages of the pantry open with that one, on
every device.

- **The choice is `chosen_at` in `household_members`**, and the latest one counts. Without a choice it is
  the household that they joined first. `current_household_id` has the rule.
- **So there is nothing to clean up.** The choice goes away with the membership, and the one before it
  counts again. A column in `users` would have to be cleared when a household is deleted. That locks the
  household before the user, which is the wrong order, and a deadlock with an admin who disables somebody.
- It only decides what a page opens with. Every route takes the household from its path.

## There is always one owner

Who owns a household is only in `household_members.role`. A partial unique index makes a second owner
impossible. It cannot promise that there is one, so these rules do:

- An owner cannot leave or be removed. They transfer the household or delete it.
- **When an admin disables the owner, the active member who joined first becomes the owner**, in the
  same transaction. Refusing to disable an owner is no option, because an admin has to be able to stop
  a stolen account at once. The old owner comes back as a member.
- When nobody active is left, the household waits. The first one who is enabled again becomes the
  owner, unless the owner is that person.

`settle_ownership` does the last two. It belongs to every change of `users.status`, so the admin pages
and `cli init` both call it.

**Every change to the members, the owner or the invitations locks the row of the household first, and
reads who is in it after that.** A query that waits for the lock itself would still see the members
from before the wait. The lock leaves room for rows that point at the household, so adding a product
never waits for it.

`tests/test_household_races.py` runs pairs of these changes at the same moment.

## Invitations

- An owner creates a link and sends it themselves. There is no email. It works once, for 7 days, and
  only for somebody who has an account already.
- **The link is shown once**, because the database only has a hash of its token.
- **The token comes after the `#`**, which a browser never sends. The page puts it in the body of a
  request. So it ends up in no access log and no `Referer` header.
- Opening a link only shows what it is for. Joining takes a click.
- Unknown, used, revoked and expired all give the same 404. Used and revoked links are deleted, and
  the expired ones of a household are cleaned up when its owner creates a new one.
- A member who opens a link does not use it up.
- **All links end when the owner changes or a member is removed.** Otherwise somebody who is removed
  could come back with a link that they had made or seen.
- Guessing is not limited, because the token has 256 random bits.

## Deleting

A delete removes the household with everything in it, and cannot be undone. That is why the owner types
the name, and why the API checks it too. **A new table that belongs to a household needs
`ondelete="CASCADE"` on its foreign key**, or deleting fails.

It is a `POST` to `/delete`. A proxy may drop the body of a `DELETE`, and a name in the address would
end up in the access log.

## Timezone

Each household has one, because it is a place. The form starts with the one of the browser. The
`tzdata` package is needed because Debian leaves out older names that browsers still report, such as
`Asia/Calcutta`.

What everything with a date has to respect:

- **An expiry date is a calendar day**, and so is the day on which a pack was opened. Store it as a `date`, never as a moment. Then changing the
  timezone of a household does not move it, and nothing has to be dated again.
- "Today" is the day in the timezone of the household, not of the server or of the person looking.
  `today_in` in `core/households.py` works it out in Python. Postgres has its own list of timezones, and a name it does
  not know is an error in the middle of a query.
- **The browser never calculates with days.** It gets "today" and every suggested date from the API, and only
  writes them down, with `lib/dates.ts`.
- A list across several households can have more than one "today".

## Audit lines

`household_created`, `household_deleted`, `household_transferred`, `household_joined`,
`household_left` and `household_member_removed`, with only the id of the household in the detail. A
transfer that follows from disabling or enabling somebody says `automatic`, and its actor is the admin.
