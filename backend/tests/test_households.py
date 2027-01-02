from datetime import UTC, datetime
from typing import get_args

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.households import FIRST_LOCATIONS, read_household
from app.core.households import HouseholdAccess, get_access, visible_household_ids
from app.core.security import COOKIE_NAME
from app.models import Household, HouseholdInvitation, HouseholdMember, User, UserStatus
from app.schemas.user import Language
from tests.conftest import MakeHousehold, MakeUser, SignIn, add_session

HOUSEHOLDS = "/api/v1/households"
USERS = "/api/v1/admin/users"
NEW = {"name": " The flat ", "timezone": "Europe/Rome", "language": "en"}


@pytest.fixture
async def owner(make_user: MakeUser, sign_in: SignIn) -> User:
    """Signed in, until a test signs somebody else in."""
    user = await make_user("owner@example.com", first_name="Olga", last_name="Owner")
    await sign_in(user)
    return user


@pytest.fixture
async def member(make_user: MakeUser) -> User:
    return await make_user("member@example.com", first_name="Mia")


@pytest.fixture
async def stranger(make_user: MakeUser, make_household: MakeHousehold) -> User:
    """Has a household too, so that being nowhere is not what keeps them out."""
    user = await make_user("stranger@example.com", first_name="Sam")
    await make_household(user, name="Elsewhere")
    return user


@pytest.fixture
async def home(owner: User, member: User, make_household: MakeHousehold) -> Household:
    return await make_household(owner, member)


async def roles(session: AsyncSession, household: Household) -> dict[int, str]:
    rows = await session.execute(
        select(HouseholdMember.user_id, HouseholdMember.role).where(
            HouseholdMember.household_id == household.id
        )
    )
    return dict(rows.all())


async def test_create_makes_you_the_owner(client: AsyncClient, owner: User) -> None:
    assert (await client.get(HOUSEHOLDS)).json() == []

    resp = await client.post(HOUSEHOLDS, json=NEW)

    assert resp.status_code == 201
    expected = {
        "id": resp.json()["id"],
        "name": "The flat",
        "timezone": "Europe/Rome",
        "role": "owner",
        "member_count": 1,
    }
    assert resp.json() == expected
    assert (await client.get(HOUSEHOLDS)).json() == [expected | {"is_current": True}]


@pytest.mark.parametrize(
    ("language", "names"),
    [("en", ["Fridge", "Freezer", "Cupboard"]), ("it", ["Frigorifero", "Freezer", "Credenza"])],
)
async def test_a_new_household_starts_with_three_locations(
    client: AsyncClient, owner: User, language: str, names: list[str]
) -> None:
    created = await client.post(HOUSEHOLDS, json=NEW | {"language": language})

    path = f"{HOUSEHOLDS}/{created.json()['id']}/locations"
    locations = (await client.get(path)).json()
    assert [location["name"] for location in locations] == names
    # Ordinary ones, so all of them can go.
    for location in locations:
        assert (await client.delete(f"{path}/{location['id']}")).status_code == 204
    assert (await client.get(path)).json() == []


def test_every_language_has_its_first_locations() -> None:
    assert set(FIRST_LOCATIONS) == set(get_args(Language))


@pytest.mark.parametrize("body", [{}, {"language": None}, {"language": "xx"}])
async def test_a_new_household_needs_a_language(
    client: AsyncClient, owner: User, body: dict[str, object]
) -> None:
    resp = await client.post(
        HOUSEHOLDS, json={"name": "The flat", "timezone": "Europe/Rome"} | body
    )

    assert resp.status_code == 422
    assert (await client.get(HOUSEHOLDS)).json() == []


async def test_a_household_is_not_created_without_its_locations(
    client: AsyncClient,
    owner: User,
    db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Two with one name, which the database refuses.
    monkeypatch.setitem(FIRST_LOCATIONS, "en", ("Fridge", "fridge"))

    with pytest.raises(IntegrityError):
        await client.post(HOUSEHOLDS, json=NEW)
    # What the end of the request does.
    await db_session.rollback()

    assert (await client.get(HOUSEHOLDS)).json() == []


@pytest.mark.parametrize(
    "change",
    [
        {"name": "  "},
        {"name": "x" * 256},
        {"timezone": "Mars/Olympus"},
        {"timezone": "Factory"},
        {"timezone": ""},
        {"timezone": "x" * 65},
    ],
)
async def test_invalid_values_are_refused(
    client: AsyncClient, home: Household, change: dict[str, str]
) -> None:
    created = await client.post(HOUSEHOLDS, json=NEW | change)
    changed = await client.patch(f"{HOUSEHOLDS}/{home.id}", json=change)

    for resp in (created, changed):
        assert resp.status_code == 422
        assert resp.json()["detail"][0]["loc"] == ["body", *change]


async def test_a_timezone_is_required(client: AsyncClient, owner: User) -> None:
    assert (
        await client.post(HOUSEHOLDS, json={"name": "Home", "language": "en"})
    ).status_code == 422


# Debian leaves these out, and Chrome still reports them.
@pytest.mark.parametrize("timezone", ["Asia/Calcutta", "Europe/Kiev", "America/Buenos_Aires"])
async def test_an_older_timezone_name_is_known(
    client: AsyncClient, owner: User, timezone: str
) -> None:
    resp = await client.post(HOUSEHOLDS, json=NEW | {"timezone": timezone})

    assert resp.json()["timezone"] == timezone


async def test_creating_a_user_creates_no_household(
    client: AsyncClient, make_user: MakeUser, sign_in: SignIn, db_session: AsyncSession
) -> None:
    await sign_in(await make_user(is_admin=True))

    await client.post(
        USERS,
        json={
            "email": "new@example.com",
            "first_name": "New",
            "last_name": "User",
            "password": "a long password",
        },
    )

    assert await db_session.scalar(select(func.count()).select_from(Household)) == 0


async def test_the_list_has_only_your_own(
    client: AsyncClient,
    home: Household,
    owner: User,
    stranger: User,
    make_household: MakeHousehold,
    db_session: AsyncSession,
) -> None:
    await make_household(stranger, owner, name="a cabin")

    body = (await client.get(HOUSEHOLDS)).json()

    assert [(item["name"], item["role"], item["member_count"]) for item in body] == [
        ("a cabin", "member", 2),
        ("Home", "owner", 2),
    ]
    visible = (await db_session.scalars(visible_household_ids(owner.id))).all()
    assert sorted(visible) == sorted(item["id"] for item in body)


# Every route about one household. {user} becomes the id of a member.
ROUTES = [
    ("GET", "", None),
    ("GET", "/members", None),
    ("POST", "/leave", None),
    ("PATCH", "", {"name": "Mine now"}),
    ("POST", "/delete", {"name": "Home"}),
    ("DELETE", "/members/{user}", None),
    ("PUT", "/owner", {"user_id": "{user}"}),
    ("GET", "/invitations", None),
    ("POST", "/invitations", None),
    ("DELETE", "/invitations/1", None),
]
FOR_MEMBERS = 3


def fill_in(path: str, body: dict[str, str] | None, user: User) -> tuple[str, dict | None]:
    if body and "user_id" in body:
        return path, {"user_id": user.id}
    return path.format(user=user.id), body


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_a_household_of_others_does_not_exist(
    client: AsyncClient,
    home: Household,
    owner: User,
    member: User,
    stranger: User,
    sign_in: SignIn,
    db_session: AsyncSession,
    method: str,
    path: str,
    body: dict[str, str] | None,
) -> None:
    await sign_in(stranger)
    path, body = fill_in(path, body, member)

    theirs = await client.request(method, f"{HOUSEHOLDS}/{home.id}{path}", json=body)
    nothing = await client.request(method, f"{HOUSEHOLDS}/{home.id + 1000}{path}", json=body)

    assert theirs.status_code == nothing.status_code == 404
    assert theirs.json() == nothing.json() == {"detail": "Household not found"}
    assert await roles(db_session, home) == {owner.id: "owner", member.id: "member"}
    assert home.name == "Home"


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_an_admin_is_no_exception(
    client: AsyncClient,
    home: Household,
    member: User,
    make_user: MakeUser,
    sign_in: SignIn,
    method: str,
    path: str,
    body: dict[str, str] | None,
) -> None:
    await sign_in(await make_user("admin@example.com", is_admin=True))
    path, body = fill_in(path, body, member)

    resp = await client.request(method, f"{HOUSEHOLDS}/{home.id}{path}", json=body)

    assert resp.status_code == 404


@pytest.mark.parametrize(("method", "path", "body"), ROUTES[FOR_MEMBERS:])
async def test_only_the_owner_manages_the_household(
    client: AsyncClient,
    home: Household,
    owner: User,
    member: User,
    sign_in: SignIn,
    db_session: AsyncSession,
    method: str,
    path: str,
    body: dict[str, str] | None,
) -> None:
    await sign_in(member)
    path, body = fill_in(path, body, member)

    resp = await client.request(method, f"{HOUSEHOLDS}/{home.id}{path}", json=body)

    assert resp.status_code == 403
    assert await roles(db_session, home) == {owner.id: "owner", member.id: "member"}
    assert home.name == "Home"


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
async def test_without_a_session_nothing_is_shown(
    client: AsyncClient, home: Household, method: str, path: str, body: dict[str, str] | None
) -> None:
    client.cookies.clear()
    path = path.replace("{user}", "1")
    if body and "user_id" in body:
        body = {"user_id": "1"}

    resp = await client.request(method, f"{HOUSEHOLDS}/{home.id}{path}", json=body)

    assert resp.status_code == 401
    assert (await client.get(HOUSEHOLDS)).status_code == 401


async def test_an_owner_who_is_disabled_while_waiting_gets_nothing(
    home: Household, owner: User, db_session: AsyncSession
) -> None:
    # The session of the request was checked before the wait for the lock.
    assert await get_access(db_session, home.id, owner.id, lock=True) is not None
    owner.status = UserStatus.disabled
    await db_session.commit()

    assert await get_access(db_session, home.id, owner.id, lock=True) is None


async def test_a_role_from_a_newer_version_is_no_owner(
    client: AsyncClient, home: Household, member: User, sign_in: SignIn, db_session: AsyncSession
) -> None:
    await db_session.execute(
        update(HouseholdMember).where(HouseholdMember.user_id == member.id).values(role="guest")
    )
    await sign_in(member)

    assert (await client.get(f"{HOUSEHOLDS}/{home.id}")).json()["role"] == "guest"
    assert (await client.patch(f"{HOUSEHOLDS}/{home.id}", json={})).status_code == 403


@pytest.mark.parametrize("household_id", ["0", "99999999999", "x"])
async def test_an_impossible_id_is_refused(
    client: AsyncClient, owner: User, household_id: str
) -> None:
    assert (await client.get(f"{HOUSEHOLDS}/{household_id}")).status_code == 422


async def test_several_spaces_become_one(client: AsyncClient, owner: User) -> None:
    created = (await client.post(HOUSEHOLDS, json=NEW | {"name": "Main \t Street"})).json()
    url = f"{HOUSEHOLDS}/{created['id']}"

    assert created["name"] == "Main Street"
    assert (await client.patch(url, json={"name": "Side  Street"})).json()["name"] == "Side Street"
    assert (await client.post(f"{url}/delete", json={"name": "Side   Street"})).status_code == 204


async def test_a_household_that_just_lost_its_last_member_can_be_read(
    home: Household, owner: User, member: User, db_session: AsyncSession
) -> None:
    owner.status = member.status = UserStatus.disabled
    await db_session.commit()

    read = await read_household(db_session, HouseholdAccess(home, "owner"))

    assert read.member_count == 0


async def test_update(client: AsyncClient, home: Household) -> None:
    renamed = await client.patch(f"{HOUSEHOLDS}/{home.id}", json={"name": " New name "})
    moved = await client.patch(f"{HOUSEHOLDS}/{home.id}", json={"timezone": "Asia/Tokyo"})

    assert (renamed.json()["name"], renamed.json()["timezone"]) == ("New name", "Europe/Amsterdam")
    assert (moved.json()["name"], moved.json()["timezone"]) == ("New name", "Asia/Tokyo")
    assert (await client.get(f"{HOUSEHOLDS}/{home.id}")).json() == moved.json()


async def test_members_see_each_other_without_an_email_address(
    client: AsyncClient, home: Household, owner: User, member: User, sign_in: SignIn
) -> None:
    await sign_in(member)

    resp = await client.get(f"{HOUSEHOLDS}/{home.id}/members")

    assert resp.json() == [
        {"id": member.id, "first_name": "Mia", "last_name": "Member", "role": "member"},
        {"id": owner.id, "first_name": "Olga", "last_name": "Owner", "role": "owner"},
    ]


async def test_a_disabled_member_is_not_shown(
    client: AsyncClient, home: Household, member: User, db_session: AsyncSession
) -> None:
    member.status = UserStatus.disabled
    await db_session.commit()

    members = (await client.get(f"{HOUSEHOLDS}/{home.id}/members")).json()

    assert [person["first_name"] for person in members] == ["Olga"]
    assert (await client.get(f"{HOUSEHOLDS}/{home.id}")).json()["member_count"] == 1


async def test_delete_wants_the_name(
    client: AsyncClient, home: Household, stranger: User, db_session: AsyncSession
) -> None:
    url = f"{HOUSEHOLDS}/{home.id}/delete"
    await client.post(f"{HOUSEHOLDS}/{home.id}/invitations")

    assert (await client.post(url)).status_code == 422
    assert (await client.post(url, json={"name": "home"})).status_code == 400
    assert (await client.get(f"{HOUSEHOLDS}/{home.id}")).status_code == 200

    assert (await client.post(url, json={"name": " Home "})).status_code == 204
    assert (await client.get(f"{HOUSEHOLDS}/{home.id}")).status_code == 404
    # Nothing of it stays behind, and the household of somebody else does.
    left = await db_session.scalars(select(HouseholdMember.user_id))
    assert left.all() == [stranger.id]
    assert (await db_session.scalars(select(HouseholdInvitation))).all() == []


async def test_a_member_leaves(
    client: AsyncClient,
    home: Household,
    owner: User,
    member: User,
    sign_in: SignIn,
    db_session: AsyncSession,
) -> None:
    await sign_in(member)

    assert (await client.post(f"{HOUSEHOLDS}/{home.id}/leave")).status_code == 204

    assert (await client.get(f"{HOUSEHOLDS}/{home.id}")).status_code == 404
    assert await roles(db_session, home) == {owner.id: "owner"}


async def test_the_owner_cannot_leave_or_be_removed(
    client: AsyncClient, home: Household, owner: User, member: User, db_session: AsyncSession
) -> None:
    left = await client.post(f"{HOUSEHOLDS}/{home.id}/leave")
    removed = await client.delete(f"{HOUSEHOLDS}/{home.id}/members/{owner.id}")

    assert (left.status_code, removed.status_code) == (409, 409)
    assert await roles(db_session, home) == {owner.id: "owner", member.id: "member"}


async def test_the_owner_cannot_leave_when_alone_either(
    client: AsyncClient, owner: User, make_household: MakeHousehold
) -> None:
    household = await make_household(owner)

    assert (await client.post(f"{HOUSEHOLDS}/{household.id}/leave")).status_code == 409


async def test_the_owner_removes_a_member(
    client: AsyncClient,
    home: Household,
    owner: User,
    member: User,
    stranger: User,
    sign_in: SignIn,
    db_session: AsyncSession,
) -> None:
    # The member may have seen this link, for example in a group chat.
    token = (await client.post(f"{HOUSEHOLDS}/{home.id}/invitations")).json()["token"]
    unknown = await client.delete(f"{HOUSEHOLDS}/{home.id}/members/{stranger.id}")
    assert len((await client.get(f"{HOUSEHOLDS}/{home.id}/invitations")).json()) == 1
    removed = await client.delete(f"{HOUSEHOLDS}/{home.id}/members/{member.id}")

    assert unknown.status_code == 404
    assert removed.status_code == 204
    assert await roles(db_session, home) == {owner.id: "owner"}
    await sign_in(member)
    assert (await client.get(HOUSEHOLDS)).json() == []
    back = await client.post("/api/v1/invitations/accept", json={"token": token})
    assert back.status_code == 404


async def test_transfer(
    client: AsyncClient, home: Household, owner: User, member: User, db_session: AsyncSession
) -> None:
    await client.post(f"{HOUSEHOLDS}/{home.id}/invitations")

    resp = await client.put(f"{HOUSEHOLDS}/{home.id}/owner", json={"user_id": member.id})

    assert (resp.status_code, resp.json()["role"]) == (200, "member")
    assert await roles(db_session, home) == {owner.id: "member", member.id: "owner"}
    # The link of the previous owner no longer works.
    assert (await db_session.scalars(select(HouseholdInvitation))).all() == []
    assert (await client.patch(f"{HOUSEHOLDS}/{home.id}", json={})).status_code == 403


async def test_a_transfer_to_yourself_changes_nothing(
    client: AsyncClient, home: Household, owner: User, db_session: AsyncSession
) -> None:
    await client.post(f"{HOUSEHOLDS}/{home.id}/invitations")

    resp = await client.put(f"{HOUSEHOLDS}/{home.id}/owner", json={"user_id": owner.id})

    assert (resp.status_code, resp.json()["role"]) == (200, "owner")
    assert len((await db_session.scalars(select(HouseholdInvitation))).all()) == 1


@pytest.mark.parametrize("who", ["stranger", "disabled"])
async def test_a_transfer_needs_an_active_member(
    client: AsyncClient,
    home: Household,
    owner: User,
    member: User,
    stranger: User,
    db_session: AsyncSession,
    who: str,
) -> None:
    member.status = UserStatus.disabled
    await db_session.commit()
    target = stranger if who == "stranger" else member

    resp = await client.put(f"{HOUSEHOLDS}/{home.id}/owner", json={"user_id": target.id})

    assert resp.status_code == 400
    assert (await roles(db_session, home))[owner.id] == "owner"


async def test_the_database_refuses_a_second_owner(
    home: Household, member: User, db_session: AsyncSession
) -> None:
    with pytest.raises(IntegrityError, match="uq_household_members_owner"):
        await db_session.execute(
            update(HouseholdMember).where(HouseholdMember.user_id == member.id).values(role="owner")
        )


# What happens to a household when an admin disables or enables somebody.


@pytest.fixture
async def admin(owner: User, make_user: MakeUser, sign_in: SignIn) -> User:
    user = await make_user("admin@example.com", is_admin=True)
    await sign_in(user)
    return user


async def set_status(client: AsyncClient, user: User, status: str) -> None:
    assert (await client.patch(f"{USERS}/{user.id}", json={"status": status})).status_code == 200


async def test_a_disabled_owner_is_followed_by_who_joined_first(
    client: AsyncClient,
    owner: User,
    member: User,
    make_user: MakeUser,
    make_household: MakeHousehold,
    admin: User,
    db_session: AsyncSession,
) -> None:
    gone = await make_user("gone@example.com", status=UserStatus.disabled)
    early = await make_user("early@example.com")
    # The lowest id is not the first one who joined.
    home = await make_household(owner, gone, early, member)
    untouched = await make_household(member, owner, name="Other")

    await set_status(client, owner, "disabled")

    assert await roles(db_session, home) == {
        owner.id: "member",
        gone.id: "member",
        early.id: "owner",
        member.id: "member",
    }
    assert await roles(db_session, untouched) == {member.id: "owner", owner.id: "member"}

    # It does not go back by itself.
    await set_status(client, owner, "active")
    assert (await roles(db_session, home))[early.id] == "owner"


async def test_the_id_decides_between_two_who_joined_together(
    client: AsyncClient,
    owner: User,
    member: User,
    make_user: MakeUser,
    make_household: MakeHousehold,
    admin: User,
    db_session: AsyncSession,
) -> None:
    later = await make_user("later@example.com")
    home = await make_household(owner, later, member)
    await db_session.execute(
        update(HouseholdMember).values(joined_at=datetime(2027, 1, 1, tzinfo=UTC))
    )

    await set_status(client, owner, "disabled")

    assert member.id < later.id
    assert (await roles(db_session, home))[member.id] == "owner"


async def test_a_household_without_anybody_waits_for_the_first_one_back(
    client: AsyncClient, home: Household, owner: User, member: User, db_session: AsyncSession
) -> None:
    db_session.add(
        User(
            email="admin@example.com",
            first_name="Test",
            last_name="Admin",
            password_hash="unused",
            is_admin=True,
        )
    )
    await client.post(f"{HOUSEHOLDS}/{home.id}/invitations")
    owner.is_admin = True
    await db_session.commit()
    await set_status(client, member, "disabled")
    other = await db_session.scalar(select(User).where(User.email == "admin@example.com"))
    assert other is not None
    client.cookies.set(COOKIE_NAME, await add_session(db_session, other))
    await set_status(client, owner, "disabled")

    assert await roles(db_session, home) == {owner.id: "owner", member.id: "member"}
    # Otherwise somebody could join a household that nobody manages.
    assert (await db_session.scalars(select(HouseholdInvitation))).all() == []

    await set_status(client, member, "active")
    assert await roles(db_session, home) == {owner.id: "member", member.id: "owner"}


async def test_the_owner_who_was_alone_comes_back_as_owner(
    client: AsyncClient,
    owner: User,
    make_household: MakeHousehold,
    admin: User,
    db_session: AsyncSession,
) -> None:
    home = await make_household(owner)

    await set_status(client, owner, "disabled")
    await set_status(client, owner, "active")

    assert await roles(db_session, home) == {owner.id: "owner"}


async def test_household_events_are_logged_with_ids_only(
    client: AsyncClient,
    home: Household,
    owner: User,
    member: User,
    make_user: MakeUser,
    sign_in: SignIn,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level("INFO", logger="app.audit")
    url = f"{HOUSEHOLDS}/{home.id}"
    await client.put(f"{url}/owner", json={"user_id": member.id})
    await client.post(f"{url}/leave")
    await sign_in(member)
    token = (await client.post(f"{url}/invitations")).json()["token"]
    await sign_in(owner)
    await client.post("/api/v1/invitations/accept", json={"token": token})
    await sign_in(member)
    await client.delete(f"{url}/members/{owner.id}")
    await client.post(f"{url}/delete", json={"name": "Home"})
    new_id = (await client.post(HOUSEHOLDS, json=NEW)).json()["id"]
    await client.post(f"{HOUSEHOLDS}/{new_id}/invitations")
    friend = await make_user("friend@example.com", is_admin=True)
    await sign_in(friend)

    def line(event: str, user: User, actor: User, detail: str) -> str:
        return (
            f"audit event=household_{event} user={user.id} actor={actor.id} "
            f'ip="127.0.0.1" detail="household={detail}"'
        )

    assert [record.getMessage() for record in caplog.records] == [
        line("transferred", member, owner, f"{home.id}"),
        line("left", owner, owner, f"{home.id}"),
        line("joined", owner, owner, f"{home.id}"),
        line("member_removed", owner, member, f"{home.id}"),
        line("deleted", member, member, f"{home.id}"),
        line("created", member, member, f"{new_id}"),
    ]


async def test_an_automatic_transfer_is_logged(
    client: AsyncClient,
    home: Household,
    owner: User,
    member: User,
    admin: User,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level("INFO", logger="app.audit")

    await set_status(client, owner, "disabled")

    assert caplog.records[-1].getMessage() == (
        f"audit event=household_transferred user={member.id} actor={admin.id} "
        f'ip="127.0.0.1" detail="household={home.id} automatic"'
    )
