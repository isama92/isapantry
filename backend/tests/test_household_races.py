"""Two requests at the same moment. Whichever wins, the rules about a household must hold."""

import asyncio

import pytest
from sqlalchemy import select

from app.models import HouseholdInvitation, User, UserStatus
from tests.conftest import Action, World, household


def set_status(target: str, status: str) -> Action:
    return lambda w: ("admin", "PATCH", f"/admin/users/{w.user_ids[target]}", {"status": status})


def accept(who: str, token: str = "link") -> Action:
    return lambda w: (who, "POST", "/invitations/accept", {"token": token})


def transfer_to(target: str) -> Action:
    return lambda w: (
        "owner",
        "PUT",
        f"/households/{w.household_id}/owner",
        {"user_id": w.user_ids[target]},
    )


def remove(target: str) -> Action:
    return lambda w: (
        "owner",
        "DELETE",
        f"/households/{w.household_id}/members/{w.user_ids[target]}",
        None,
    )


@pytest.mark.parametrize("swapped", [False, True])
@pytest.mark.parametrize(
    ("one", "two"),
    [
        (set_status("owner", "disabled"), household("first", "POST", "/leave")),
        (set_status("owner", "disabled"), remove("first")),
        (set_status("owner", "disabled"), transfer_to("first")),
        (set_status("owner", "disabled"), accept("guest")),
        (set_status("owner", "disabled"), household("owner", "POST", "/invitations")),
        (set_status("owner", "disabled"), set_status("first", "disabled")),
        (set_status("first", "disabled"), transfer_to("first")),
        (household("first", "POST", "/leave"), transfer_to("first")),
        (transfer_to("first"), transfer_to("second")),
        (household("owner", "POST", "/delete", {"name": "Home"}), accept("guest")),
    ],
)
async def test_there_is_always_one_owner(world: World, race, one, two, swapped: bool) -> None:  # type: ignore[no-untyped-def]
    codes = await race(*((two, one) if swapped else (one, two)))

    assert max(codes) < 500
    assert min(codes) < 300
    await world.check_owner()


async def test_nobody_joins_a_household_that_lost_everybody(world: World, race) -> None:  # type: ignore[no-untyped-def]
    for name in ("first", "second"):
        await world.request(*household(name, "POST", "/leave")(world))

    codes = await race(set_status("owner", "disabled"), accept("guest"))

    assert codes[0] == 200
    assert codes[1] in (200, 404)
    await world.check_owner()


async def test_two_who_come_back_together_make_one_owner(world: World, race) -> None:  # type: ignore[no-untyped-def]
    for name in ("first", "second", "owner"):
        await world.request(*set_status(name, "disabled")(world))

    assert await race(set_status("first", "active"), set_status("second", "active")) == [200, 200]

    await world.check_owner()


async def test_a_link_lets_in_one_person(world: World, race) -> None:  # type: ignore[no-untyped-def]
    codes = await race(accept("guest"), accept("other"))

    assert sorted(codes) == [200, 404]
    members = await world.members()
    assert (world.user_ids["guest"] in members) != (world.user_ids["other"] in members)


async def test_one_person_with_two_links_uses_one(world: World, race) -> None:  # type: ignore[no-untyped-def]
    assert sorted(await race(accept("guest"), accept("guest", "second link"))) == [200, 409]

    async with world.factory() as session:
        assert len((await session.scalars(select(HouseholdInvitation))).all()) == 1


async def test_a_disabled_owner_leaves_no_link_behind(world: World, race) -> None:  # type: ignore[no-untyped-def]
    await race(set_status("owner", "disabled"), household("owner", "POST", "/invitations"))

    async with world.factory() as session:
        assert (await session.scalars(select(HouseholdInvitation))).all() == []
        owner = await session.get(User, world.user_ids["owner"])
        assert owner is not None
        assert owner.status == UserStatus.disabled


async def test_somebody_who_is_being_disabled_cannot_join(world: World) -> None:
    async with world.factory() as admin:
        guest = await admin.get(User, world.user_ids["guest"])
        assert guest is not None
        guest.status = UserStatus.disabled
        # Written but not committed, so the accept still sees an active user.
        await admin.flush()
        accepting = asyncio.create_task(world.request(*accept("guest")(world)))
        done, _ = await asyncio.wait([accepting], timeout=0.5)
        assert not done
        await admin.commit()

    assert (await accepting).status_code == 401
    assert world.user_ids["guest"] not in await world.members()
