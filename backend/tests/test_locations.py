import pytest
from httpx import AsyncClient, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Household, Location, User
from tests.conftest import MakeHousehold, MakeUser, SignIn


@pytest.fixture
async def member(make_user: MakeUser, sign_in: SignIn) -> User:
    """Signed in, and not the owner of `home`."""
    user = await make_user()
    await sign_in(user)
    return user


@pytest.fixture
async def home(member: User, make_user: MakeUser, make_household: MakeHousehold) -> Household:
    return await make_household(await make_user("owner@example.com"), member)


@pytest.fixture
def path(home: Household) -> str:
    return f"/api/v1/households/{home.id}/locations"


async def add(client: AsyncClient, path: str, name: str = "Fridge") -> dict:
    resp = await client.post(path, json={"name": name})
    assert resp.status_code == 201, resp.text
    return resp.json()


async def names(client: AsyncClient, path: str) -> list[str]:
    resp = await client.get(path)
    assert resp.status_code == 200, resp.text
    return [location["name"] for location in resp.json()]


async def test_a_member_adds_renames_and_removes(client: AsyncClient, path: str) -> None:
    created = await add(client, path, "  Top   shelf ")
    url = f"{path}/{created['id']}"
    assert created == {"id": created["id"], "name": "Top shelf"}

    renamed = await client.patch(url, json={"name": "Cellar"})
    assert (renamed.status_code, renamed.json()) == (200, created | {"name": "Cellar"})
    assert (await client.get(path)).json() == [renamed.json() | {"batch_count": 0}]

    removed = await client.delete(url)
    assert (removed.status_code, removed.content) == (204, b"")
    assert await names(client, path) == []


async def test_the_order_is_that_of_adding(client: AsyncClient, path: str) -> None:
    first = await add(client, path, "Fridge")
    for name in ("cellar", "Attic"):
        await add(client, path, name)

    await client.patch(f"{path}/{first['id']}", json={"name": "Zone"})

    assert await names(client, path) == ["Zone", "cellar", "Attic"]


@pytest.mark.parametrize("name", ["  ", "x" * 256, "a\x00", "\u0958" * 200, 5])
async def test_invalid_names_are_refused(client: AsyncClient, path: str, name: object) -> None:
    location = await add(client, path)

    created = await client.post(path, json={"name": name})
    renamed = await client.patch(f"{path}/{location['id']}", json={"name": name})

    assert (created.status_code, renamed.status_code) == (422, 422)
    assert await names(client, path) == ["Fridge"]


async def test_a_name_is_required(client: AsyncClient, path: str) -> None:
    for body in ({}, {"name": None}):
        assert (await client.post(path, json=body)).status_code == 422


@pytest.mark.parametrize("body", [{}, {"name": None}])
async def test_an_update_without_a_name_changes_nothing(
    client: AsyncClient, path: str, body: dict[str, object]
) -> None:
    location = await add(client, path)

    assert (await client.patch(f"{path}/{location['id']}", json=body)).json() == location


@pytest.mark.parametrize(
    ("taken", "name"),
    [
        ("Fridge", "fRIDGE"),
        ("È QUI", "è qui"),
        ("Caffè", "Caffe\u0300"),
        ("Top shelf", "top  shelf"),
    ],
)
async def test_a_name_is_there_once(client: AsyncClient, path: str, taken: str, name: str) -> None:
    await add(client, path, taken)
    other = await add(client, path, "Other")

    created = await client.post(path, json={"name": name})
    renamed = await client.patch(f"{path}/{other['id']}", json={"name": name})

    for resp in (created, renamed):
        assert resp.status_code == 409
        assert resp.json() == {"detail": "A location with this name already exists"}
    assert await names(client, path) == [taken, "Other"]


async def test_the_case_of_its_own_name_can_change(client: AsyncClient, path: str) -> None:
    location = await add(client, path, "fridge")

    resp = await client.patch(f"{path}/{location['id']}", json={"name": "Fridge"})

    assert resp.json()["name"] == "Fridge"


async def test_a_name_is_free_again_after_removing(client: AsyncClient, path: str) -> None:
    location = await add(client, path)
    await client.delete(f"{path}/{location['id']}")

    await add(client, path)


async def every_request(client: AsyncClient, path: str, location_id: int) -> list[Response]:
    return [
        await client.get(path),
        await client.post(path, json={"name": "Theirs"}),
        await client.patch(f"{path}/{location_id}", json={"name": "Theirs"}),
        await client.delete(f"{path}/{location_id}"),
    ]


async def test_another_household_does_not_exist(
    client: AsyncClient,
    path: str,
    member: User,
    make_user: MakeUser,
    make_household: MakeHousehold,
    sign_in: SignIn,
) -> None:
    location = await add(client, path)
    stranger = await make_user("stranger@example.com", is_admin=True)
    elsewhere = await make_household(stranger)
    await sign_in(stranger)

    for resp in await every_request(client, path, location["id"]):
        assert resp.status_code == 404
        assert resp.json() == {"detail": "Household not found"}
    own = f"/api/v1/households/{elsewhere.id}/locations"
    assert await names(client, own) == []
    # Nor does a name there matter here.
    await add(client, own)
    await sign_in(member)
    assert (await client.get(path)).json() == [location | {"batch_count": 0}]


async def test_a_location_is_only_found_through_its_own_household(
    client: AsyncClient, path: str, member: User, make_household: MakeHousehold
) -> None:
    """For somebody who is in both."""
    location = await add(client, path)
    other = await make_household(member, name="Cabin")
    wrong = f"/api/v1/households/{other.id}/locations/{location['id']}"

    for resp in (await client.patch(wrong, json={"name": "New"}), await client.delete(wrong)):
        assert resp.status_code == 404
        assert resp.json() == {"detail": "Location not found"}
    assert (await client.get(path)).json() == [location | {"batch_count": 0}]


async def test_locations_need_a_session(client: AsyncClient, path: str) -> None:
    location = await add(client, path)
    client.cookies.clear()

    for resp in await every_request(client, path, location["id"]):
        assert resp.status_code == 401


async def test_an_unknown_location(client: AsyncClient, path: str) -> None:
    for location_id, code in ((999_999, 404), (0, 422), (2**31, 422)):
        url = f"{path}/{location_id}"
        assert (await client.patch(url, json={"name": "New"})).status_code == code
        assert (await client.delete(url)).status_code == code


async def test_deleting_a_household_deletes_its_locations(
    client: AsyncClient,
    path: str,
    home: Household,
    make_household: MakeHousehold,
    member: User,
    db_session: AsyncSession,
) -> None:
    await add(client, path)
    own = await make_household(member, name="Mine")
    await add(client, f"/api/v1/households/{own.id}/locations")

    resp = await client.post(f"/api/v1/households/{own.id}/delete", json={"name": "Mine"})

    assert resp.status_code == 204
    left = await db_session.scalars(select(Location.household_id))
    assert left.all() == [home.id]
