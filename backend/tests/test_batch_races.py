"""What is in the house, while somebody else changes the same thing."""

import asyncio
from decimal import Decimal

import pytest
from sqlalchemy import delete, select

from app.core.households import hold_household, lock_household
from app.core.stock import lock_stock
from app.models import PACK, Batch, Household, Location, Product
from tests.conftest import BOTH_ORDERS, DELETE_HOME, Action, World, household, in_order

ACTIONS = pytest.mark.parametrize("what", ["add", "move", "correct", "open", "remove"])


class Pantry:
    """Three packs of one product in the fridge, and an empty cellar."""

    def __init__(self, world: World, product: int, fridge: int, cellar: int, batch: int) -> None:
        self.world = world
        self.product, self.fridge, self.cellar, self.batch = product, fridge, cellar, batch
        self.quantity = "3"

    def open(self, who: str = "first") -> Action:
        body = {"quantity_was": self.quantity, "expires_on": None}
        return household(who, "POST", f"/batches/{self.batch}/open", body)

    def change(self, **body: object) -> Action:
        return household("first", "PATCH", f"/batches/{self.batch}", body)

    def add(self) -> Action:
        body = {"product_id": self.product, "quantity": "1", "location_id": self.cellar}
        return household("first", "POST", "/batches", body)

    def remove_location(self, location_id: int) -> Action:
        return household("owner", "DELETE", f"/locations/{location_id}")

    def action(self, what: str) -> Action:
        return {
            "add": self.add(),
            "move": self.change(location_id=self.cellar),
            "correct": self.change(quantity="5", quantity_was="3"),
            "open": self.open(),
            "remove": household("first", "DELETE", f"/batches/{self.batch}"),
        }[what]

    async def batches(self) -> list[tuple[str, int | None, bool]]:
        """The quantity, the location and whether it is opened."""
        async with self.world.factory() as session:
            rows = await session.scalars(select(Batch).order_by(Batch.id))
            return [
                (f"{one.quantity.normalize():f}", one.location_id, one.opened_on is not None)
                for one in rows
            ]


@pytest.fixture
async def pantry(world: World) -> Pantry:
    return await fill(world, "3")


async def fill(world: World, quantity: str) -> Pantry:
    async with world.factory() as session:
        product = Product(household_id=world.household_id, name="Milk")
        fridge, cellar = (
            Location(household_id=world.household_id, name=name) for name in ("Fridge", "Cellar")
        )
        session.add_all([product, fridge, cellar])
        await session.flush()
        batch = Batch(
            household_id=world.household_id,
            product_id=product.id,
            location_id=fridge.id,
            quantity=Decimal(quantity),
            unit=PACK,
        )
        session.add(batch)
        await session.commit()
        pantry = Pantry(world, product.id, fridge.id, cellar.id, batch.id)
        pantry.quantity = quantity
        return pantry


@pytest.mark.parametrize(
    ("quantity", "left"),
    [
        ("3", [("1", True), ("2", False)]),
        # The second one saw the pack at 50% in the question, and never a full one.
        ("1.5", [("0.5", True), ("1", False)]),
        ("1", [("1", True)]),
    ],
)
async def test_two_people_open_a_pack_of_the_same_batch(
    world: World,
    race,  # type: ignore[no-untyped-def]
    quantity: str,
    left: list[tuple[str, bool]],
) -> None:
    pantry = await fill(world, quantity)

    assert sorted(await race(pantry.open(), pantry.open("owner"))) == [200, 409]

    batches = [(amount, opened) for amount, _, opened in await pantry.batches()]
    assert sorted(batches) == left
    assert sum(Decimal(amount) for amount, _ in batches) == Decimal(quantity)


@BOTH_ORDERS
async def test_opening_a_pack_while_somebody_corrects_the_quantity(
    world: World,
    race,  # type: ignore[no-untyped-def]
    pantry: Pantry,
    swapped: bool,
) -> None:
    corrected, opened = await in_order(
        race, pantry.action("correct"), pantry.open("owner"), swapped
    )

    assert sorted([corrected, opened]) == [200, 409]
    total = sum(Decimal(amount) for amount, _, _ in await pantry.batches())
    # Never 6, which is the new count and the opened pack on top.
    assert total == (5 if corrected == 200 else 3)


@BOTH_ORDERS
@ACTIONS
@pytest.mark.parametrize("place", ["fridge", "cellar"])
async def test_a_location_that_is_being_removed(
    world: World,
    race,  # type: ignore[no-untyped-def]
    pantry: Pantry,
    swapped: bool,
    what: str,
    place: str,
) -> None:
    removing = pantry.remove_location(getattr(pantry, place))

    changed, removed = await in_order(race, pantry.action(what), removing, swapped)

    assert changed in (200, 201, 204, 404)
    assert removed == 204
    batches = await pantry.batches()
    assert all(location != getattr(pantry, place) for _, location, _ in batches)
    # The only thing that takes food away is removing it.
    assert sum(Decimal(amount) for amount, _, _ in batches) == {
        "add": 4 if changed == 201 else 3,
        "correct": 5,
        "remove": 0,
    }.get(what, 3)


@ACTIONS
async def test_a_change_waits_for_a_location_that_is_being_removed(
    world: World, pantry: Pantry, what: str
) -> None:
    """In the race above they rarely meet halfway. Here they do."""
    async with world.factory() as other:
        await lock_household(other, world.household_id)
        waiting = await start(world, pantry.action(what))
        await other.execute(delete(Location).where(Location.id == pantry.cellar))
        await other.commit()

    assert (await waiting).status_code == {"add": 404, "move": 404, "remove": 204}.get(what, 200)


async def test_removing_a_location_waits_for_a_pack_that_is_being_opened(
    world: World, pantry: Pantry
) -> None:
    """The opened pack points at the location too. If removing held that and waited for the batch,
    each would have what the other one needs."""
    async with world.factory() as other:
        await hold_household(other, world.household_id)
        batch = await other.scalar(select(Batch).with_for_update(key_share=True))
        assert batch is not None
        waiting = await start(world, pantry.remove_location(pantry.fridge))
        batch.quantity = Decimal(2)
        other.add(
            Batch(
                household_id=world.household_id,
                product_id=pantry.product,
                location_id=pantry.fridge,
                quantity=Decimal(1),
                unit=PACK,
            )
        )
        await other.commit()

    assert (await waiting).status_code == 204
    assert await pantry.batches() == [("2", None, False), ("1", None, False)]


async def test_changes_to_what_is_in_the_house_do_not_wait_for_each_other(
    world: World, pantry: Pantry
) -> None:
    async with world.factory() as other:
        await hold_household(other, world.household_id)
        async with asyncio.timeout(5):
            added = await world.request(*pantry.add()(world))

    assert added.status_code == 201


@BOTH_ORDERS
async def test_adding_stock_while_somebody_archives_the_product(
    world: World,
    race,  # type: ignore[no-untyped-def]
    pantry: Pantry,
    swapped: bool,
) -> None:
    archiving = household("owner", "PATCH", f"/products/{pantry.product}", {"is_archived": True})

    added, archived = await in_order(race, pantry.add(), archiving, swapped)

    assert added in (201, 409)
    assert archived == 200
    assert len(await pantry.batches()) == (2 if added == 201 else 1)


async def test_adding_stock_waits_for_somebody_who_archives_the_product(
    world: World, pantry: Pantry
) -> None:
    async with world.factory() as other:
        product = await other.get_one(Product, pantry.product)
        product.is_archived = True
        await other.flush()
        waiting = await start(world, pantry.add())
        await other.commit()

    assert (await waiting).status_code == 409
    assert len(await pantry.batches()) == 1


@BOTH_ORDERS
@ACTIONS
async def test_a_household_that_is_being_deleted(
    world: World,
    race,  # type: ignore[no-untyped-def]
    pantry: Pantry,
    swapped: bool,
    what: str,
) -> None:
    changed, deleted = await in_order(race, pantry.action(what), DELETE_HOME, swapped)

    assert changed in (200, 201, 204, 404)
    assert deleted == 204
    assert await pantry.batches() == []


@ACTIONS
async def test_whoever_waits_for_a_deleted_household_finds_nothing(
    world: World, pantry: Pantry, what: str
) -> None:
    async with world.factory() as owner:
        await owner.execute(delete(Household).where(Household.id == world.household_id))
        waiting = await start(world, pantry.action(what))
        await owner.commit()

    answer = await waiting
    assert (answer.status_code, answer.json()) == (404, {"detail": "Household not found"})


@pytest.mark.parametrize("what", ["move", "correct", "open", "remove"])
async def test_whoever_waits_for_a_removed_batch_finds_nothing(
    world: World, pantry: Pantry, what: str
) -> None:
    async with world.factory() as other:
        await lock_stock(other, world.household_id, pantry.product)
        await other.execute(delete(Batch).where(Batch.id == pantry.batch))
        waiting = await start(world, pantry.action(what))
        await other.commit()

    assert (await waiting).status_code == 404


async def start(world: World, action: Action) -> asyncio.Task:
    """A request that has to wait for what the test holds."""
    waiting = asyncio.create_task(world.request(*action(world)))
    done, _ = await asyncio.wait([waiting], timeout=0.5)
    assert not done
    return waiting
