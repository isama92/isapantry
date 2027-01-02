import pytest
from httpx import AsyncClient

from app.models import Household, User
from tests.conftest import MakeHousehold, MakeUser, SignIn

HOUSEHOLDS = "/api/v1/households"


@pytest.fixture
async def other(make_user: MakeUser) -> User:
    return await make_user("other@example.com")


@pytest.fixture
async def me(make_user: MakeUser, sign_in: SignIn) -> User:
    user = await make_user()
    await sign_in(user)
    return user


@pytest.fixture
async def homes(me: User, other: User, make_household: MakeHousehold) -> list[Household]:
    """Somebody else's, where this user joined a day later, and two of their own. In the list the
    second comes first."""
    return [
        await make_household(other, me, name="A"),
        await make_household(me, name="C"),
        await make_household(me, name="B"),
    ]


async def current(client: AsyncClient) -> str:
    """Also checks that there is exactly one."""
    (name,) = [home["name"] for home in (await client.get(HOUSEHOLDS)).json() if home["is_current"]]
    return name


async def choose(client: AsyncClient, household: Household) -> int:
    return (await client.put(f"{HOUSEHOLDS}/{household.id}/current")).status_code


async def test_without_a_choice_it_is_the_one_you_joined_first(
    client: AsyncClient, homes: list[Household]
) -> None:
    # Of the two that they joined at the same moment, the one that was made first.
    assert await current(client) == "C"


async def test_the_choice_belongs_to_the_account(
    client: AsyncClient, homes: list[Household], me: User, other: User, sign_in: SignIn
) -> None:
    for household in (homes[2], homes[0]):
        assert await choose(client, household) == 204
        assert await current(client) == household.name

    await choose(client, homes[2])
    # Somebody else chooses the one that they share.
    await sign_in(other)
    await choose(client, homes[0])
    # Another session of the first user.
    await sign_in(me)
    assert await current(client) == "B"


async def test_leaving_and_deleting_fall_back(client: AsyncClient, homes: list[Household]) -> None:
    await choose(client, homes[2])
    await choose(client, homes[0])

    await client.post(f"{HOUSEHOLDS}/{homes[0].id}/leave")
    # The one that was chosen before that.
    assert await current(client) == "B"

    await client.post(f"{HOUSEHOLDS}/{homes[2].id}/delete", json={"name": "B"})
    assert await current(client) == "C"

    await client.post(f"{HOUSEHOLDS}/{homes[1].id}/delete", json={"name": "C"})
    assert (await client.get(HOUSEHOLDS)).json() == []


async def test_being_removed_falls_back(
    client: AsyncClient, homes: list[Household], me: User, other: User, sign_in: SignIn
) -> None:
    await choose(client, homes[0])
    await sign_in(other)
    await client.delete(f"{HOUSEHOLDS}/{homes[0].id}/members/{me.id}")

    await sign_in(me)
    assert await current(client) == "C"


async def test_nobody_chooses_a_household_they_are_not_in(
    client: AsyncClient, homes: list[Household], other: User, make_household: MakeHousehold
) -> None:
    secret = await make_household(other, name="Secret")

    for household_id in (secret.id, 999_999):
        resp = await client.put(f"{HOUSEHOLDS}/{household_id}/current")
        assert resp.status_code == 404
        assert resp.json() == {"detail": "Household not found"}
    assert await current(client) == "C"


async def test_choosing_needs_a_session(client: AsyncClient, homes: list[Household]) -> None:
    client.cookies.clear()

    assert await choose(client, homes[0]) == 401
