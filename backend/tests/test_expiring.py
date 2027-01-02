from datetime import UTC, date, datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from httpx import AsyncClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.core import households
from app.models import Household, User
from tests.conftest import MakeHousehold, MakeUser, SignIn, post

# In Amsterdam, where the household is, it is the 2nd already.
NOW = datetime(2027, 1, 1, 23, 30, tzinfo=UTC)
TODAY = date(2027, 1, 2)


class Clock(datetime):
    moment = NOW

    @classmethod
    def now(cls, tz=None):  # type: ignore[no-untyped-def]
        return cls.moment.astimezone(tz)


@pytest.fixture(autouse=True)
def clock(monkeypatch: pytest.MonkeyPatch) -> type[Clock]:
    monkeypatch.setattr(Clock, "moment", NOW)
    monkeypatch.setattr(households, "datetime", Clock)
    return Clock


async def expiring(client: AsyncClient, root: str, **params: object) -> dict:
    resp = await client.get(f"{root}/expiring", params=params)
    assert resp.status_code == 200, resp.text
    return resp.json()


async def add(client: AsyncClient, root: str, product: int, day: date | None, **more: object):  # type: ignore[no-untyped-def]
    body = {"quantity": "1", "expires_on": day and day.isoformat()} | more
    return (await post(client, f"{root}/batches", product_id=product, **body))["id"]


async def product(client: AsyncClient, root: str, name: str) -> int:
    return (await post(client, f"{root}/products", name=name))["id"]


async def days(client: AsyncClient, root: str) -> list[int]:
    """How many days each row has left. The line on the overview has to say how many rows there
    are, so every test that looks at the rows checks that too."""
    page = await expiring(client, root)
    found = [item["days_left"] for item in page["items"]]
    resp = await client.get(f"{root}/pantry")
    line = resp.json()
    assert (line["expired_total"], line["soon_total"]) == (
        len([day for day in found if day < 0]),
        len([day for day in found if day >= 0]),
    )
    assert page["total"] == len(found)
    return found


async def use(  # type: ignore[no-untyped-def]
    client: AsyncClient, root: str, product: int, batch: int, quantity="1", was="1", kind="used"
) -> int:
    change = await post(
        client,
        f"{root}/stock-changes",
        product_id=product,
        kind=kind,
        quantity=quantity,
        batch={"id": batch, "quantity_was": was},
        request_id=str(uuid4()),
    )
    return change["id"]


async def test_nothing_to_warn_about(client: AsyncClient, root: str, milk: int) -> None:
    await add(client, root, milk, None)

    assert await expiring(client, root) == {
        "items": [],
        "total": 0,
        "page": 1,
        "page_size": 100,
        "today": "2027-01-02",
        "soon_days": 7,
        "last_change": None,
    }
    assert await days(client, root) == []


async def test_which_days_count(client: AsyncClient, root: str, milk: int) -> None:
    for left in (8, 7, 1, 0, -1, -400):
        await add(client, root, milk, TODAY + timedelta(days=left))

    # The seventh day is the last one, and nothing is too old.
    assert await days(client, root) == [-400, -1, 0, 1, 7]


@pytest.mark.parametrize(
    ("timezone", "last_moment", "today"),
    [
        ("Europe/Amsterdam", "2027-01-02T23:59:59", "2027-01-02"),
        # These two are 25 hours apart.
        ("Pacific/Kiritimati", "2027-01-02T23:59:59", "2027-01-02"),
        ("Pacific/Pago_Pago", "2027-01-02T23:59:59", "2027-01-02"),
        ("Asia/Kolkata", "2027-01-02T23:59:59", "2027-01-02"),
        # The day before the clock changes, that day itself, and back again in autumn.
        ("Europe/Amsterdam", "2027-03-27T23:59:59", "2027-03-27"),
        ("Europe/Amsterdam", "2027-03-28T23:59:59", "2027-03-28"),
        ("Europe/Amsterdam", "2027-10-31T23:59:59", "2027-10-31"),
        # Here the clock changes at midnight, so the 5th starts at one o'clock.
        ("America/Santiago", "2027-09-04T23:59:59", "2027-09-04"),
    ],
)
async def test_a_batch_moves_at_midnight_in_the_household(
    client: AsyncClient,
    root: str,
    milk: int,
    home: Household,
    db_session: AsyncSession,
    clock: type[Clock],
    timezone: str,
    last_moment: str,
    today: str,
) -> None:
    home.timezone = timezone
    await db_session.commit()
    first = date.fromisoformat(today)
    for left in (-1, 0, 1, 7, 8):
        await add(client, root, milk, first + timedelta(days=left))

    last = datetime.fromisoformat(last_moment).replace(tzinfo=ZoneInfo(timezone))
    clock.moment = last.astimezone(UTC)
    assert (await expiring(client, root))["today"] == today
    assert await days(client, root) == [-1, 0, 1, 7]

    clock.moment += timedelta(seconds=1)
    assert await days(client, root) == [-2, -1, 0, 6, 7]


async def test_a_row_has_what_somebody_needs_to_act_on_it(
    client: AsyncClient, root: str, milk: int, fridge: dict
) -> None:
    batch = await add(
        client, root, milk, TODAY + timedelta(days=30), quantity="2.5", location_id=fridge["id"]
    )
    opening = {"quantity_was": "2.5", "expires_on": "2027-01-05"}
    resp = await client.post(f"{root}/batches/{batch}/open", json=opening)
    assert resp.is_success

    (item,) = (await expiring(client, root))["items"]

    # Only the opened pack, with the date that it got by opening it.
    assert item == {
        "id": resp.json()["id"],
        "product_id": milk,
        "product_name": "Milk",
        "is_archived": False,
        "quantity": "0.5",
        "expires_on": "2027-01-05",
        "location": fridge,
        "opened_on": "2027-01-02",
        "days_left": 3,
        "has_others": True,
    }


async def test_it_says_whether_there_is_more_of_a_product(
    client: AsyncClient, root: str, milk: int
) -> None:
    await add(client, root, milk, TODAY)
    await add(client, root, await product(client, root, "Eggs"), TODAY)
    assert [item["has_others"] for item in (await expiring(client, root))["items"]] == [
        False,
        False,
    ]

    # Also when that one is not in the list.
    await add(client, root, milk, None)
    assert {
        item["product_name"]: item["has_others"] for item in (await expiring(client, root))["items"]
    } == {"Eggs": False, "Milk": True}


async def test_the_most_urgent_first(client: AsyncClient, root: str, milk: int) -> None:
    zucchini, eclairs, bread = [
        await product(client, root, name) for name in ("Zucchini", "Éclairs", "bread")
    ]
    await add(client, root, zucchini, TODAY + timedelta(days=1))
    await add(client, root, milk, TODAY + timedelta(days=2))
    await add(client, root, eclairs, TODAY + timedelta(days=2))
    await add(client, root, bread, TODAY + timedelta(days=2))
    await add(client, root, zucchini, TODAY - timedelta(days=3))
    opened = await add(client, root, zucchini, TODAY + timedelta(days=9))
    opening = {"quantity_was": "1", "expires_on": "2027-01-04"}
    assert (await client.post(f"{root}/batches/{opened}/open", json=opening)).is_success

    pages = [await expiring(client, root, page=page, page_size=4) for page in (1, 2, 3)]

    assert [
        [(item["product_name"], item["days_left"]) for item in page["items"]] for page in pages
    ] == [
        # On the same day the opened pack, and then by name.
        [("Zucchini", -3), ("Zucchini", 1), ("Zucchini", 2), ("bread", 2)],
        [("Éclairs", 2), ("Milk", 2)],
        [],
    ]
    assert {page["total"] for page in pages} == {6}


async def test_equal_rows_keep_their_order_over_the_pages(
    client: AsyncClient, root: str, milk: int
) -> None:
    ids = [await add(client, root, milk, TODAY) for _ in range(5)]

    pages = [await expiring(client, root, page=page, page_size=1) for page in range(1, 6)]

    assert [page["items"][0]["id"] for page in pages] == ids


async def test_an_archived_product_is_there_while_some_of_it_is_left(
    client: AsyncClient, root: str, milk: int
) -> None:
    batch = await add(client, root, milk, TODAY)
    resp = await client.patch(f"{root}/products/{milk}", json={"is_archived": True})
    assert resp.is_success

    assert await days(client, root) == [0]
    assert (await expiring(client, root))["items"][0]["is_archived"] is True
    await use(client, root, milk, batch, kind="thrown_away")
    assert await days(client, root) == []


async def test_the_line_ignores_a_search_and_a_filter(
    client: AsyncClient, root: str, milk: int, fridge: dict
) -> None:
    await add(client, root, milk, TODAY)
    await add(client, root, milk, TODAY - timedelta(days=1))

    for params in ({"search": "bread"}, {"location": fridge["id"]}, {"stock": "out"}):
        page = (await client.get(f"{root}/pantry", params=params)).json()
        assert (page["items"], page["expired_total"], page["soon_total"]) == ([], 1, 1)


async def test_the_last_change_is_there_without_its_batch(
    client: AsyncClient, root: str, milk: int
) -> None:
    eggs = await product(client, root, "Eggs")
    batch = await add(client, root, milk, TODAY)
    later = await add(client, root, eggs, TODAY + timedelta(days=8))
    # Adding took nothing from the list.
    assert (await expiring(client, root))["last_change"] is None

    change = await use(client, root, milk, batch, kind="thrown_away")
    # Neither of these was ever in it.
    await use(client, root, eggs, later)
    await add(client, root, eggs, TODAY)

    page = await expiring(client, root)
    assert [item["product_name"] for item in page["items"]] == ["Eggs"]
    last = page["last_change"]
    assert last["product_name"] == "Milk"
    assert (last["change"]["id"], last["change"]["kind"]) == (change, "thrown_away")
    assert last["change"]["can_undo"] is True

    assert (await client.post(f"{root}/stock-changes/{change}/undo")).is_success
    page = await expiring(client, root)
    assert [item["product_name"] for item in page["items"]] == ["Eggs", "Milk"]
    assert page["items"][1]["id"] == batch
    assert page["last_change"]["change"]["is_undone"] is True


async def test_the_last_change_cannot_be_undone_after_another_one(
    client: AsyncClient, root: str, milk: int
) -> None:
    change = await use(client, root, milk, await add(client, root, milk, TODAY))
    await add(client, root, milk, None)

    last = (await expiring(client, root))["last_change"]["change"]

    assert (last["id"], last["can_undo"]) == (change, False)


async def test_the_number_of_queries_does_not_grow(
    client: AsyncClient, root: str, fridge: dict, test_engine: AsyncEngine
) -> None:
    seen: list[str] = []

    def count(_conn: object, _cursor: object, statement: str, *_: object) -> None:
        if statement.startswith("SELECT"):
            seen.append(statement)

    event.listen(test_engine.sync_engine, "before_cursor_execute", count)
    try:
        amounts = []
        for number in range(1, 8):
            one = await product(client, root, f"Product {number}")
            await use(client, root, one, await add(client, root, one, TODAY))
            await add(client, root, one, TODAY, location_id=fridge["id"])
            if number in (1, 7):
                seen.clear()
                assert len((await expiring(client, root))["items"]) == number
                amounts.append(len(seen))
    finally:
        event.remove(test_engine.sync_engine, "before_cursor_execute", count)

    assert amounts[0] == amounts[1] > 0


@pytest.mark.parametrize("params", [{"page": 0}, {"page_size": 101}])
async def test_it_refuses_what_makes_no_sense(
    client: AsyncClient, root: str, params: dict[str, object]
) -> None:
    assert (await client.get(f"{root}/expiring", params=params)).status_code == 422


async def test_another_household_gives_nothing_away(
    client: AsyncClient,
    root: str,
    milk: int,
    make_user: MakeUser,
    make_household: MakeHousehold,
    sign_in: SignIn,
) -> None:
    await add(client, root, milk, TODAY)
    await use(client, root, milk, await add(client, root, milk, TODAY))
    stranger = await make_user("stranger@example.com", is_admin=True)
    own = f"/api/v1/households/{(await make_household(stranger)).id}"
    await sign_in(stranger)

    resp = await client.get(f"{root}/expiring")
    assert (resp.status_code, resp.json()) == (404, {"detail": "Household not found"})
    page = await expiring(client, own)
    assert (page["items"], page["total"], page["last_change"]) == ([], 0, None)
    assert await days(client, own) == []


async def test_somebody_in_two_households_sees_each_by_itself(
    client: AsyncClient, root: str, milk: int, member: User, make_household: MakeHousehold
) -> None:
    other = f"/api/v1/households/{(await make_household(member, name='Cabin')).id}"
    await add(client, root, milk, TODAY)
    for left in (1, 2):
        wood = await product(client, other, f"Wood {left}")
        await add(client, other, wood, TODAY + timedelta(days=left))

    assert await days(client, root) == [0]
    assert await days(client, other) == [1, 2]


async def test_it_needs_a_session(client: AsyncClient, root: str) -> None:
    client.cookies.clear()
    assert (await client.get(f"{root}/expiring")).status_code == 401
