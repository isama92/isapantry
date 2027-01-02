"""Locations, while somebody else changes the same thing."""

import asyncio

import pytest
from sqlalchemy import delete, select, update

from app.core.households import lock_household
from app.models import Household, Location
from tests.conftest import BOTH_ORDERS, DELETE_HOME, Action, World, household, in_order


async def add(world: World, name: str) -> int:
    resp = await world.request(*household("owner", "POST", "/locations", {"name": name})(world))
    assert resp.status_code == 201
    return resp.json()["id"]


def rename(location_id: int, name: str, who: str = "first") -> Action:
    return household(who, "PATCH", f"/locations/{location_id}", {"name": name})


def remove(location_id: int, who: str = "owner") -> Action:
    return household(who, "DELETE", f"/locations/{location_id}")


async def locations(world: World) -> list[str]:
    async with world.factory() as session:
        return list(await session.scalars(select(Location.name).order_by(Location.id)))


async def test_two_people_add_the_same_name(world: World, race) -> None:  # type: ignore[no-untyped-def]
    codes = await race(
        household("owner", "POST", "/locations", {"name": "Fridge"}),
        household("first", "POST", "/locations", {"name": "fridge"}),
    )

    assert sorted(codes) == [201, 409]
    assert len(await locations(world)) == 1


@BOTH_ORDERS
async def test_two_locations_swap_their_names(world: World, race, swapped: bool) -> None:  # type: ignore[no-untyped-def]
    fridge, cellar = await add(world, "Fridge"), await add(world, "Cellar")
    one, two = rename(fridge, "Cellar"), rename(cellar, "Fridge", "owner")

    assert await in_order(race, one, two, swapped) == (409, 409)
    assert await locations(world) == ["Fridge", "Cellar"]


async def test_a_new_name_waits_for_another_new_name(world: World) -> None:
    """In the race above they rarely meet halfway. Here they do, and without the lock on the
    household each would hold the row that the other one needs."""
    fridge, cellar = await add(world, "Fridge"), await add(world, "Cellar")
    async with world.factory() as other:
        await lock_household(other, world.household_id)
        await other.execute(update(Location).where(Location.id == fridge).values(name="Attic"))
        waiting = asyncio.create_task(world.request(*rename(cellar, "Fridge")(world)))
        done, _ = await asyncio.wait([waiting], timeout=0.5)
        assert not done
        await other.execute(update(Location).where(Location.id == cellar).values(name="Barn"))
        await other.commit()

    assert (await waiting).status_code == 200
    assert await locations(world) == ["Attic", "Fridge"]


async def test_two_people_remove_the_same_location(world: World, race) -> None:  # type: ignore[no-untyped-def]
    fridge = await add(world, "Fridge")

    assert sorted(await race(remove(fridge), remove(fridge, "first"))) == [204, 404]


@BOTH_ORDERS
async def test_renaming_a_location_that_is_being_removed(
    world: World,
    race,  # type: ignore[no-untyped-def]
    swapped: bool,
) -> None:
    fridge = await add(world, "Fridge")

    renamed, removed = await in_order(race, rename(fridge, "Cellar"), remove(fridge), swapped)

    assert renamed in (200, 404)
    assert removed == 204
    assert await locations(world) == []


@BOTH_ORDERS
@pytest.mark.parametrize("what", ["add", "rename", "remove"])
async def test_a_household_that_is_being_deleted(
    world: World,
    race,  # type: ignore[no-untyped-def]
    swapped: bool,
    what: str,
) -> None:
    changing = change(what, await add(world, "Fridge"))

    changed, deleted = await in_order(race, changing, DELETE_HOME, swapped)

    assert changed in (200, 201, 204, 404)
    assert deleted == 204
    assert await locations(world) == []


@pytest.mark.parametrize("what", ["add", "rename", "remove"])
async def test_whoever_waits_for_a_deleted_household_finds_nothing(world: World, what: str) -> None:
    action = change(what, await add(world, "Fridge"))

    statement = delete(Household).where(Household.id == world.household_id)
    assert await answer_after(world, statement, action) == 404


@pytest.mark.parametrize("what", ["rename", "remove"])
async def test_whoever_waits_for_a_removed_location_finds_nothing(world: World, what: str) -> None:
    fridge = await add(world, "Fridge")

    statement = delete(Location).where(Location.id == fridge)
    assert await answer_after(world, statement, change(what, fridge)) == 404


def change(what: str, location_id: int) -> Action:
    return {
        "add": household("first", "POST", "/locations", {"name": "Cellar"}),
        "rename": rename(location_id, "Cellar"),
        "remove": remove(location_id, "first"),
    }[what]


async def answer_after(world: World, statement, action: Action) -> int:  # type: ignore[no-untyped-def]
    """The code for a request that starts after the statement, and before its commit."""
    async with world.factory() as other:
        await other.execute(statement)
        waiting = asyncio.create_task(world.request(*action(world)))
        done, _ = await asyncio.wait([waiting], timeout=0.5)
        assert not done
        await other.commit()
    return (await waiting).status_code
