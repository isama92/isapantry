from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Household, HouseholdInvitation, HouseholdMember, User
from tests.conftest import MakeHousehold, MakeUser, SignIn

PREVIEW = "/api/v1/invitations/preview"
ACCEPT = "/api/v1/invitations/accept"


@pytest.fixture
async def owner(make_user: MakeUser, sign_in: SignIn) -> User:
    user = await make_user("owner@example.com", first_name="Olga")
    await sign_in(user)
    return user


@pytest.fixture
async def guest(make_user: MakeUser) -> User:
    return await make_user("guest@example.com", first_name="Gus")


@pytest.fixture
async def home(owner: User, make_household: MakeHousehold) -> Household:
    return await make_household(owner)


@pytest.fixture
async def url(home: Household) -> str:
    return f"/api/v1/households/{home.id}/invitations"


@pytest.fixture
async def token(client: AsyncClient, url: str) -> str:
    return (await client.post(url)).json()["token"]


async def member_ids(session: AsyncSession) -> list[int]:
    return sorted(await session.scalars(select(HouseholdMember.user_id)))


async def test_a_link_is_shown_once_and_stored_as_a_hash(
    client: AsyncClient, url: str, db_session: AsyncSession
) -> None:
    resp = await client.post(url)

    assert resp.status_code == 201
    token = resp.json()["token"]
    assert len(token) >= 43
    invitation = (await db_session.scalars(select(HouseholdInvitation))).one()
    assert token != invitation.token_hash
    assert invitation.expires_at - invitation.created_at == timedelta(days=7)

    listed = await client.get(url)
    assert [item["id"] for item in listed.json()] == [invitation.id]
    assert set(listed.json()[0]) == {"id", "created_at", "expires_at"}


async def test_joining(
    client: AsyncClient,
    home: Household,
    token: str,
    url: str,
    owner: User,
    guest: User,
    sign_in: SignIn,
    db_session: AsyncSession,
) -> None:
    await sign_in(guest)

    seen = await client.post(PREVIEW, json={"token": token})
    assert seen.json() == {
        "household_name": "Home",
        "owner_first_name": "Olga",
        "already_member": False,
    }
    # Looking is not joining.
    assert await member_ids(db_session) == [owner.id]

    joined = await client.post(ACCEPT, json={"token": token})
    assert joined.status_code == 200
    assert (joined.json()["id"], joined.json()["role"]) == (home.id, "member")
    assert joined.json()["member_count"] == 2
    assert await member_ids(db_session) == sorted([owner.id, guest.id])

    await sign_in(owner)
    assert (await client.get(url)).json() == []


async def spoil(
    how: str, client: AsyncClient, url: str, session: AsyncSession, make_user: MakeUser
) -> None:
    """Ends the one link that there is, while its owner is signed in."""
    invitation = (await session.scalars(select(HouseholdInvitation))).one()
    match how:
        case "revoked":
            assert (await client.delete(f"{url}/{invitation.id}")).status_code == 204
        case "expired":
            await session.execute(update(HouseholdInvitation).values(expires_at=datetime.now(UTC)))
        case "household deleted":
            await client.post(url.replace("invitations", "delete"), json={"name": "Home"})


@pytest.mark.parametrize("how", ["revoked", "expired", "household deleted", "unknown"])
@pytest.mark.parametrize("path", [PREVIEW, ACCEPT])
async def test_a_link_that_no_longer_works(
    client: AsyncClient,
    token: str,
    url: str,
    owner: User,
    guest: User,
    make_user: MakeUser,
    sign_in: SignIn,
    db_session: AsyncSession,
    how: str,
    path: str,
) -> None:
    await spoil(how, client, url, db_session, make_user)
    await sign_in(guest)

    resp = await client.post(path, json={"token": "unknown" if how == "unknown" else token})

    assert resp.status_code == 404
    assert resp.json() == {"detail": "This invitation is not valid"}
    assert guest.id not in await member_ids(db_session)


@pytest.mark.parametrize("path", [PREVIEW, ACCEPT])
async def test_a_used_link_no_longer_works(
    client: AsyncClient,
    token: str,
    guest: User,
    make_user: MakeUser,
    sign_in: SignIn,
    db_session: AsyncSession,
    path: str,
) -> None:
    await sign_in(guest)
    await client.post(ACCEPT, json={"token": token})
    late = await make_user("late@example.com")
    await sign_in(late)

    assert (await client.post(path, json={"token": token})).status_code == 404
    assert late.id not in await member_ids(db_session)


async def test_a_member_does_not_use_up_the_link(
    client: AsyncClient, token: str, guest: User, sign_in: SignIn
) -> None:
    # Signed in as the owner, who is in the household already.
    assert (await client.post(PREVIEW, json={"token": token})).json()["already_member"] is True
    assert (await client.post(ACCEPT, json={"token": token})).status_code == 409

    await sign_in(guest)
    assert (await client.post(ACCEPT, json={"token": token})).status_code == 200


@pytest.mark.parametrize("path", [PREVIEW, ACCEPT])
async def test_a_link_needs_an_account(client: AsyncClient, token: str, path: str) -> None:
    client.cookies.clear()

    assert (await client.post(path, json={"token": token})).status_code == 401


async def test_a_removed_owner_cannot_use_an_old_link(
    client: AsyncClient,
    home: Household,
    token: str,
    owner: User,
    guest: User,
    sign_in: SignIn,
) -> None:
    await sign_in(guest)
    await client.post(ACCEPT, json={"token": token})
    await sign_in(owner)
    kept = (await client.post(f"/api/v1/households/{home.id}/invitations")).json()["token"]
    await client.put(f"/api/v1/households/{home.id}/owner", json={"user_id": guest.id})
    await client.post(f"/api/v1/households/{home.id}/leave")

    assert (await client.post(ACCEPT, json={"token": kept})).status_code == 404


async def test_another_owner_cannot_revoke_the_link(
    client: AsyncClient,
    token: str,
    guest: User,
    sign_in: SignIn,
    make_household: MakeHousehold,
    db_session: AsyncSession,
) -> None:
    invitation = (await db_session.scalars(select(HouseholdInvitation))).one()
    other = await make_household(guest, name="Other")
    await sign_in(guest)

    await client.delete(f"/api/v1/households/{other.id}/invitations/{invitation.id}")

    assert (await client.post(PREVIEW, json={"token": token})).status_code == 200


async def test_expired_links_are_not_listed_and_cleaned_up(
    client: AsyncClient,
    token: str,
    url: str,
    home: Household,
    owner: User,
    make_household: MakeHousehold,
    db_session: AsyncSession,
) -> None:
    await db_session.execute(
        update(HouseholdInvitation).values(expires_at=datetime.now(UTC) - timedelta(seconds=1))
    )
    assert (await client.get(url)).json() == []
    # Of a household that is not locked here, so its rows have to be left alone.
    other = await make_household(owner, name="Other")
    past = datetime.now(UTC) - timedelta(days=1)
    db_session.add(HouseholdInvitation(token_hash="old", household_id=other.id, expires_at=past))
    await db_session.commit()

    await client.post(url)

    left = (await db_session.scalars(select(HouseholdInvitation))).all()
    assert sorted(item.household_id for item in left) == sorted([home.id, other.id])


async def test_the_token_is_not_repeated_in_a_refusal(client: AsyncClient, owner: User) -> None:
    resp = await client.post(ACCEPT, json={"token": "secret" * 20})

    assert resp.status_code == 422
    assert "secret" not in resp.text
