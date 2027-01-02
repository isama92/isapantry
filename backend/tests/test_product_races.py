"""Products, and the choice of a household, while somebody else changes the same thing."""

import asyncio

import pytest
from sqlalchemy import delete, select, update

from app.core.households import lock_household
from app.models import Household, HouseholdMember, Product
from tests.conftest import BOTH_ORDERS, DELETE_HOME, Action, World, household, in_order


async def add(world: World, name: str) -> int:
    resp = await world.request(*household("owner", "POST", "/products", {"name": name})(world))
    assert resp.status_code == 201
    return resp.json()["id"]


def rename(product_id: int, name: str) -> Action:
    return household("first", "PATCH", f"/products/{product_id}", {"name": name})


async def products(world: World) -> list[str]:
    async with world.factory() as session:
        return list(await session.scalars(select(Product.name).order_by(Product.name)))


async def test_two_people_add_the_same_name(world: World, race) -> None:  # type: ignore[no-untyped-def]
    codes = await race(
        household("owner", "POST", "/products", {"name": "Milk"}),
        household("first", "POST", "/products", {"name": "milk"}),
    )

    assert sorted(codes) == [201, 409]
    assert len(await products(world)) == 1


@BOTH_ORDERS
async def test_two_products_swap_their_names(world: World, race, swapped: bool) -> None:  # type: ignore[no-untyped-def]
    milk, tea = await add(world, "Milk"), await add(world, "Tea")

    assert await in_order(race, rename(milk, "Tea"), rename(tea, "Milk"), swapped) == (409, 409)
    assert await products(world) == ["Milk", "Tea"]


async def test_a_new_name_waits_for_another_new_name(world: World) -> None:
    """In the race above they rarely meet halfway. Here they do, and without the lock on the
    household each would hold the row that the other one needs."""
    milk, tea = await add(world, "Milk"), await add(world, "Tea")
    async with world.factory() as other:
        await lock_household(other, world.household_id)
        await other.execute(update(Product).where(Product.id == milk).values(name="Cocoa"))
        waiting = asyncio.create_task(world.request(*rename(tea, "Milk")(world)))
        done, _ = await asyncio.wait([waiting], timeout=0.5)
        assert not done
        await other.execute(update(Product).where(Product.id == tea).values(name="Juice"))
        await other.commit()

    assert (await waiting).status_code == 200
    assert await products(world) == ["Cocoa", "Milk"]


@BOTH_ORDERS
async def test_a_new_product_in_a_household_that_is_being_deleted(
    world: World,
    race,  # type: ignore[no-untyped-def]
    swapped: bool,
) -> None:
    adding = household("first", "POST", "/products", {"name": "Milk"})

    added, deleted = await in_order(race, adding, DELETE_HOME, swapped)

    assert added in (201, 404)
    assert deleted == 204
    assert await products(world) == []


@pytest.mark.parametrize("what", ["add", "archive", "rename"])
async def test_whoever_waits_for_a_delete_finds_nothing(world: World, what: str) -> None:
    product_id = await add(world, "Milk")
    action = {
        "add": household("first", "POST", "/products", {"name": "Tea"}),
        "archive": household("first", "PATCH", f"/products/{product_id}", {"is_archived": True}),
        "rename": rename(product_id, "Tea"),
    }[what]
    async with world.factory() as owner:
        # Deleted but not committed, so the other one is still let in.
        await owner.execute(delete(Household).where(Household.id == world.household_id))
        waiting = asyncio.create_task(world.request(*action(world)))
        done, _ = await asyncio.wait([waiting], timeout=0.5)
        assert not done
        await owner.commit()

    assert (await waiting).status_code == 404


@BOTH_ORDERS
@pytest.mark.parametrize("change", [{"name": "Tea"}, {"is_archived": True}])
async def test_changing_a_product_in_a_household_that_is_being_deleted(
    world: World,
    race,  # type: ignore[no-untyped-def]
    swapped: bool,
    change: dict[str, object],
) -> None:
    product_id = await add(world, "Milk")
    changing = household("first", "PATCH", f"/products/{product_id}", change)

    changed, deleted = await in_order(race, changing, DELETE_HOME, swapped)

    assert changed in (200, 404)
    assert deleted == 204
    assert await products(world) == []


@BOTH_ORDERS
@pytest.mark.parametrize("already", [False, True])
async def test_choosing_a_household_that_is_being_deleted(
    world: World,
    race,  # type: ignore[no-untyped-def]
    swapped: bool,
    already: bool,
) -> None:
    choosing = household("first", "PUT", "/current")
    if already:
        await world.request(*choosing(world))

    chosen, deleted = await in_order(race, choosing, DELETE_HOME, swapped)

    assert chosen in (204, 404)
    assert deleted == 204
    async with world.factory() as session:
        assert (await session.scalars(select(Household))).all() == []
        assert (await session.scalars(select(HouseholdMember))).all() == []


@BOTH_ORDERS
async def test_choosing_a_household_while_an_admin_disables_its_owner(
    world: World,
    race,  # type: ignore[no-untyped-def]
    swapped: bool,
) -> None:
    def disable(w: World) -> tuple[str, str, str, object]:
        return ("admin", "DELETE", f"/admin/users/{w.user_ids['owner']}", None)

    codes = await in_order(race, household("first", "PUT", "/current"), disable, swapped)

    assert codes == (204, 204)
    await world.check_owner()
