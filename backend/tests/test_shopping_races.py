"""The shopping list, while somebody else does something with the same things."""

from collections.abc import AsyncIterator
from decimal import Decimal

import pytest
from httpx import Response
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.households import lock_household
from app.core.stock import lock_stock
from app.db.session import get_session
from app.main import app
from app.models import PACK, Household, Product, ShoppingItem
from tests.conftest import BOTH_ORDERS, DELETE_HOME, Action, World, household, in_order
from tests.test_batch_races import Pantry, fill, start


class Shop(Pantry):
    """One pack of milk with a minimum of three."""

    def put(self, who: str = "first", **body: object) -> Action:
        return household(who, "POST", "/shopping-list", body)

    def tick(self, who: str = "first", ticked: bool = True) -> Action:
        path = f"/shopping-list/products/{self.product}"
        return household(who, "PATCH", path, {"is_ticked": ticked})

    def buy(self, quantity: str, who: str = "second") -> Action:
        return household(
            who, "POST", "/batches", {"product_id": self.product, "quantity": quantity}
        )

    def edit(self, **body: object) -> Action:
        return household("owner", "PATCH", f"/products/{self.product}", body)

    async def send(self, action: Action) -> Response:
        """Also after a race, which leaves a session behind that waits for the other request."""

        async def own_session() -> AsyncIterator[AsyncSession]:
            async with self.world.factory() as session:
                yield session

        app.dependency_overrides[get_session] = own_session
        return await self.world.request(*action(self.world))

    async def rows(self) -> list[tuple[str, int | None, bool]]:
        page = (await self.send(household("owner", "GET", "/shopping-list"))).json()
        return [(row["name"], row["quantity"], row["is_ticked"]) for row in page["items"]]

    async def stored(self) -> int:
        async with self.world.factory() as session:
            return len((await session.scalars(select(ShoppingItem))).all())


@pytest.fixture
async def shop(world: World) -> Shop:
    pantry = await fill(world, "1")
    async with world.factory() as session:
        await session.execute(
            update(Product).values(minimum_stock=Decimal(3), minimum_stock_unit=PACK)
        )
        await session.commit()
    return Shop(world, pantry.product, pantry.fridge, pantry.cellar, pantry.batch)


async def test_ticking_at_the_same_moment(race, shop: Shop) -> None:  # type: ignore[no-untyped-def]
    assert await race(shop.tick(), shop.tick("second")) == [204, 204]

    assert await shop.rows() == [("Milk", 2, True)]
    assert await shop.stored() == 1


@pytest.mark.parametrize(
    "one", [{"name": "Candles"}, {"name": "milk", "quantity": 5}, {"product": True, "quantity": 5}]
)
async def test_adding_the_same_at_the_same_moment(race, shop: Shop, one: dict) -> None:  # type: ignore[no-untyped-def]
    body = {"product_id": shop.product, "quantity": 5} if "product" in one else one

    assert await race(shop.put(**body), shop.put("second", **body)) == [201, 201]

    assert await shop.stored() == 1
    assert ("Milk", 5, False) in await shop.rows() or ("Candles", None, False) in await shop.rows()


@BOTH_ORDERS
async def test_a_product_by_its_name_and_by_its_id(race, shop: Shop, swapped: bool) -> None:  # type: ignore[no-untyped-def]
    by_id = shop.put(product_id=shop.product, quantity=5)

    codes = await in_order(race, by_id, shop.put("second", name="MILK", quantity=5), swapped)

    assert codes == (201, 201)
    assert await shop.rows() == [("Milk", 5, False)]


@BOTH_ORDERS
async def test_ticking_while_somebody_adds_the_packs(race, shop: Shop, swapped: bool) -> None:  # type: ignore[no-untyped-def]
    ticked, bought = await in_order(race, shop.tick(), shop.buy("2"), swapped)

    assert ticked in (204, 404)
    assert bought == 201
    assert await shop.rows() == []
    # And nothing is left that would count later.
    await shop.send(household("owner", "DELETE", f"/batches/{shop.batch}"))
    assert await shop.rows() == [("Milk", 1, False)]


@BOTH_ORDERS
@pytest.mark.parametrize("body", [{"is_archived": True}, {"is_archived": True, "name": "Old milk"}])
@pytest.mark.parametrize("what", ["tick", "put", "name"])
async def test_a_product_that_is_being_archived(  # type: ignore[no-untyped-def]
    race, shop: Shop, swapped: bool, what: str, body: dict
) -> None:
    action = {
        "tick": shop.tick(),
        "put": shop.put(product_id=shop.product),
        "name": shop.put(name="Milk"),
    }[what]

    done, archived = await in_order(race, action, shop.edit(**body), swapped)

    assert archived == 200
    assert done in (201, 204, 404, 409)
    # Nothing of the product, and at most something of that name.
    assert await shop.rows() in ([], [("Milk", None, False)])
    await shop.send(shop.edit(is_archived=False))
    assert all(not ticked for _, _, ticked in await shop.rows())


@BOTH_ORDERS
@pytest.mark.parametrize("what", ["tick", "product", "thing", "minimum"])
async def test_a_household_that_is_being_deleted(  # type: ignore[no-untyped-def]
    race, shop: Shop, swapped: bool, what: str
) -> None:
    await shop.send(shop.tick())
    action = {
        "tick": shop.tick(ticked=False),
        "product": shop.put(product_id=shop.product),
        "thing": shop.put(name="Candles"),
        "minimum": shop.edit(minimum_stock=None),
    }[what]

    done, deleted = await in_order(race, action, DELETE_HOME, swapped)

    assert done in (200, 201, 204, 404)
    assert deleted == 204
    assert await shop.stored() == 0


@BOTH_ORDERS
async def test_clearing_while_somebody_takes_the_tick_away(  # type: ignore[no-untyped-def]
    race, shop: Shop, swapped: bool
) -> None:
    added = (await shop.send(shop.put(name="Candles"))).json()
    path = f"/shopping-list/things/{added['thing_id']}"
    await shop.send(household("first", "PATCH", path, {"is_ticked": True}))
    clear = household("first", "POST", "/shopping-list/clear", {"thing_ids": [added["thing_id"]]})

    untick = household("second", "PATCH", path, {"is_ticked": False})
    cleared, unticked = await in_order(race, clear, untick, swapped)

    assert cleared == 204
    # Whoever still needs them either keeps them, or is told that they are gone.
    left = [name for name, *_ in await shop.rows()]
    assert (unticked, "Candles" in left) in ((204, True), (404, False))


async def test_a_tick_waits_for_a_change_of_the_stock(world: World, shop: Shop) -> None:
    async with world.factory() as other:
        assert await lock_stock(other, world.household_id, shop.product) is not None
        waiting = await start(world, shop.tick())
        await other.execute(update(Product).values(minimum_stock=Decimal(1)))
        await other.commit()

    assert (await waiting).status_code == 404


async def test_another_minimum_waits_for_the_household_before_the_product(
    world: World, shop: Shop
) -> None:
    """Deleting a household holds it, and then needs everything in it."""
    await shop.send(shop.tick())
    async with world.factory() as other:
        await other.execute(
            select(Household).where(Household.id == world.household_id).with_for_update()
        )
        await other.execute(select(ShoppingItem).with_for_update())
        waiting = await start(world, shop.edit(minimum_stock=None, is_archived=True))
        await other.execute(select(Product).with_for_update(nowait=True))
        await other.commit()

    assert (await waiting).status_code == 200
    assert await shop.stored() == 0


async def test_the_limit_counts_what_somebody_else_is_adding(world: World, shop: Shop) -> None:
    async with world.factory() as other:
        await lock_household(other, world.household_id)
        waiting = await start(world, shop.put(name="Candles"))
        other.add_all(
            ShoppingItem(household_id=world.household_id, name=f"Thing {number}", asked_after=0)
            for number in range(200)
        )
        await other.commit()

    assert (await waiting).status_code == 409
