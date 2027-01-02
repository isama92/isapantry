"""Using stock and undoing it, while somebody else changes the same thing."""

from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import delete, select, update

from app.core.stock import hold_for_change, last_change_id, lock_stock
from app.models import Batch, Household, Location, Product, StockChange, User
from tests.conftest import BOTH_ORDERS, DELETE_HOME, Action, World, household, in_order
from tests.test_batch_races import Pantry, fill, start


class Kitchen(Pantry):
    """Three packs in the fridge, of which one was used before the test: there were four."""

    used_id: int

    def use(self, quantity: str = "1", who: str = "first", request_id: str | None = None) -> Action:
        body = {
            "product_id": self.product,
            "quantity": quantity,
            "kind": "used",
            "request_id": request_id or str(uuid4()),
        }
        return household(who, "POST", "/stock-changes", body)

    def undo(self, who: str = "first") -> Action:
        return household(who, "POST", f"/stock-changes/{self.used_id}/undo")

    def action(self, what: str) -> Action:
        extra = {"use": self.use(), "use up": self.use("3"), "undo": self.undo("second")}
        return extra[what] if what in extra else super().action(what)

    async def total(self) -> Decimal:
        batches = await self.batches()
        return sum((Decimal(quantity) for quantity, _, _ in batches), Decimal(0))

    async def undone(self) -> int:
        async with self.world.factory() as session:
            rows = await session.scalars(
                select(StockChange).where(StockChange.undone_at.is_not(None))
            )
            return len(rows.all())


@pytest.fixture
async def kitchen(world: World) -> Kitchen:
    pantry = await fill(world, "4")
    kitchen = Kitchen(world, pantry.product, pantry.fridge, pantry.cellar, pantry.batch)
    used = await world.request(*kitchen.use()(world))
    assert used.status_code == 201
    kitchen.used_id = used.json()["id"]
    return kitchen


@pytest.mark.parametrize(
    ("first", "second", "codes", "left"),
    [
        ("2", "2", [201, 409], 1),
        ("3", "3", [201, 409], 0),
        ("1.5", "1.5", [201, 201], 0),
        ("0.5", "1", [201, 201], Decimal("1.5")),
    ],
)
@BOTH_ORDERS
async def test_two_people_cannot_use_what_is_not_there(
    race,  # type: ignore[no-untyped-def]
    kitchen: Kitchen,
    swapped: bool,
    first: str,
    second: str,
    codes: list[int],
    left: Decimal,
) -> None:
    answers = await in_order(race, kitchen.use(first), kitchen.use(second, "owner"), swapped)

    assert sorted(answers) == codes
    assert await kitchen.total() == left


async def test_the_same_request_twice_at_the_same_moment(
    race,  # type: ignore[no-untyped-def]
    kitchen: Kitchen,
) -> None:
    again = kitchen.use(request_id=str(uuid4()))

    assert await race(again, again) == [201, 201]
    assert await kitchen.total() == 2


async def test_undoing_twice_at_the_same_moment(
    race,  # type: ignore[no-untyped-def]
    kitchen: Kitchen,
) -> None:
    assert await race(kitchen.undo(), kitchen.undo("owner")) == [200, 200]

    assert await kitchen.total() == 4
    assert await kitchen.undone() == 1


async def test_undoing_something_used_up_twice_at_the_same_moment(
    world: World,
    race,  # type: ignore[no-untyped-def]
    kitchen: Kitchen,
) -> None:
    """There is no batch left that anybody could lock."""
    used = await world.request(*kitchen.use("3")(world))
    kitchen.used_id = used.json()["id"]

    assert await race(kitchen.undo(), kitchen.undo("owner")) == [200, 200]

    assert await kitchen.total() == 3


@BOTH_ORDERS
@pytest.mark.parametrize("what", ["use", "use up", "add", "move", "correct", "open", "remove"])
async def test_undoing_while_somebody_changes_something_else(
    race,  # type: ignore[no-untyped-def]
    kitchen: Kitchen,
    swapped: bool,
    what: str,
) -> None:
    undone, changed = await in_order(race, kitchen.undo("second"), kitchen.action(what), swapped)

    # Either the undo came too late, or the other one found four packs again.
    assert undone in (200, 409)
    start_with = 4 if undone == 200 else 3
    worked = changed in (200, 201, 204)
    assert worked or (undone == 200 and changed == 409)
    after = {"use": -1, "use up": -3, "add": 1, "remove": -start_with, "correct": 5 - start_with}
    assert await kitchen.total() == start_with + (after.get(what, 0) if worked else 0)


@BOTH_ORDERS
@pytest.mark.parametrize("place", ["fridge", "cellar"])
@pytest.mark.parametrize("what", ["use", "use up", "undo"])
async def test_a_location_that_is_being_removed(
    race,  # type: ignore[no-untyped-def]
    kitchen: Kitchen,
    swapped: bool,
    what: str,
    place: str,
) -> None:
    removing = kitchen.remove_location(getattr(kitchen, place))

    changed, removed = await in_order(race, kitchen.action(what), removing, swapped)

    assert (changed, removed) == (200 if what == "undo" else 201, 204)
    assert await kitchen.total() == {"use": 2, "use up": 0, "undo": 4}[what]
    gone = getattr(kitchen, place)
    assert all(location != gone for _, location, _ in await kitchen.batches())


async def test_undoing_waits_for_a_location_that_is_being_removed(
    world: World, kitchen: Kitchen
) -> None:
    async with world.factory() as other:
        await other.execute(
            select(Household).where(Household.id == world.household_id).with_for_update()
        )
        waiting = await start(world, kitchen.undo())
        await other.execute(delete(Location).where(Location.id == kitchen.fridge))
        await other.commit()

    assert (await waiting).status_code == 200
    assert await kitchen.batches() == [("4", None, False)]


@BOTH_ORDERS
@pytest.mark.parametrize("what", ["use", "use up", "undo"])
async def test_a_product_that_is_being_archived(
    race,  # type: ignore[no-untyped-def]
    kitchen: Kitchen,
    swapped: bool,
    what: str,
) -> None:
    # With a name, which locks the household too.
    body = {"is_archived": True, "name": "Old milk"}
    archiving = household("owner", "PATCH", f"/products/{kitchen.product}", body)

    changed, archived = await in_order(race, kitchen.action(what), archiving, swapped)

    assert (changed, archived) == (200 if what == "undo" else 201, 200)


@BOTH_ORDERS
@pytest.mark.parametrize("what", ["use", "use up", "undo"])
async def test_a_household_that_is_being_deleted(
    race,  # type: ignore[no-untyped-def]
    kitchen: Kitchen,
    swapped: bool,
    what: str,
) -> None:
    changed, deleted = await in_order(race, kitchen.action(what), DELETE_HOME, swapped)

    assert changed in (200, 201, 404)
    assert deleted == 204
    assert await kitchen.batches() == []


async def test_undoing_waits_for_another_change_and_is_then_too_late(
    world: World, kitchen: Kitchen
) -> None:
    async with world.factory() as other:
        await hold_for_change(other, world.household_id, world.user_ids["owner"])
        assert await lock_stock(other, world.household_id, kitchen.product) is not None
        waiting = await start(world, kitchen.undo())
        other.add(
            StockChange(
                household_id=world.household_id, product_id=kitchen.product, kind="corrected"
            )
        )
        await other.execute(update(Batch).values(quantity=Decimal(1)))
        await other.commit()

    assert (await waiting).status_code == 409
    assert await kitchen.total() == 1


@pytest.mark.parametrize("what", ["use", "undo", "add", "open"])
async def test_an_admin_who_disables_whoever_changes_the_stock(
    world: World, kitchen: Kitchen, what: str
) -> None:
    """A new address locks the user for everybody, and disabling then needs the household. If a
    change held the household before the user, each would have what the other one needs."""
    who = world.user_ids["first"]
    action = kitchen.undo() if what == "undo" else kitchen.action(what)
    async with world.factory() as admin:
        await admin.execute(update(User).where(User.id == who).values(email="new@example.com"))
        # Past the check of the session, which locks nothing, and now it waits for the user.
        waiting = await start(world, action)
        await admin.execute(
            select(Household)
            .where(Household.id == world.household_id)
            .with_for_update(key_share=True, nowait=True)
        )
        await admin.commit()

    assert (await waiting).status_code in (200, 201)


async def test_changes_of_two_products_do_not_wait_for_each_other(
    world: World, kitchen: Kitchen
) -> None:
    async with world.factory() as other:
        tea = Product(household_id=world.household_id, name="Tea")
        other.add(tea)
        await other.commit()
        await hold_for_change(other, world.household_id, world.user_ids["first"])
        stock = await lock_stock(other, world.household_id, tea.id)
        assert stock is not None
        assert await last_change_id(other, stock.product) is None

        used = await world.request(*kitchen.use()(world))

    assert used.status_code == 201
