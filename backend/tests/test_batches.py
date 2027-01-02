from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest
from httpx import AsyncClient, Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import households
from app.models import PACK, Batch, Household, Location, Product, User
from tests.conftest import MakeHousehold, MakeUser, SignIn

# In Amsterdam, where the household is, it is the 2nd already.
NOW = datetime(2027, 1, 1, 23, 30, tzinfo=UTC)
TODAY = date(2027, 1, 2)


@pytest.fixture(autouse=True)
def _clock(monkeypatch: pytest.MonkeyPatch) -> None:
    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):  # type: ignore[no-untyped-def]
            return NOW.astimezone(tz)

    monkeypatch.setattr(households, "datetime", Clock)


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
def root(home: Household) -> str:
    return f"/api/v1/households/{home.id}"


async def post(client: AsyncClient, url: str, **body: object) -> dict:
    resp = await client.post(url, json=body)
    assert resp.status_code == 201, resp.text
    return resp.json()


@pytest.fixture
async def milk(client: AsyncClient, root: str) -> int:
    created = await post(
        client, f"{root}/products", name="Milk", shelf_life_days=7, opened_shelf_life_days=3
    )
    return created["id"]


@pytest.fixture
async def fridge(client: AsyncClient, root: str) -> dict:
    return await post(client, f"{root}/locations", name="Fridge")


async def add(
    client: AsyncClient, root: str, product_id: int, quantity: str = "1", **fields: object
) -> dict:
    return await post(client, f"{root}/batches", product_id=product_id, quantity=quantity, **fields)


async def stock(client: AsyncClient, root: str, product_id: int) -> dict:
    resp = await client.get(f"{root}/batches", params={"product_id": product_id})
    assert resp.status_code == 200, resp.text
    return resp.json()


async def summary(client: AsyncClient, root: str, product_id: int) -> list[tuple]:
    batches = (await stock(client, root, product_id))["batches"]
    return [(one["quantity"], one["expires_on"], one["opened_on"]) for one in batches]


async def test_a_batch_needs_only_a_quantity(client: AsyncClient, root: str, milk: int) -> None:
    created = await add(client, root, milk)

    assert created == {
        "id": created["id"],
        "product_id": milk,
        "quantity": "1",
        "expires_on": None,
        "location": None,
        "opened_on": None,
    }


async def test_two_and_a_half_packs_are_stored_exactly(
    client: AsyncClient, root: str, milk: int, fridge: dict, db_session: AsyncSession
) -> None:
    created = await add(
        client, root, milk, "2.50", expires_on="2026-12-30", location_id=fridge["id"]
    )

    assert created["quantity"] == "2.5"
    assert created["location"] == fridge
    batch = (await db_session.scalars(select(Batch))).one()
    await db_session.refresh(batch)
    assert (batch.quantity, batch.unit) == (Decimal("2.5"), PACK)
    # In the past, for somebody who adds what they find.
    assert batch.expires_on == date(2026, 12, 30)


async def test_what_is_in_the_house_is_in_the_order_in_which_it_expires(
    client: AsyncClient, root: str, milk: int
) -> None:
    for quantity, expires_on in (
        ("1", None),
        ("2", "2027-02-01"),
        ("3", "2027-01-05"),
        ("4", "2027-02-01"),
        ("5", None),
    ):
        await add(client, root, milk, quantity, expires_on=expires_on)
    last = (await stock(client, root, milk))["batches"][-1]
    await client.post(
        f"{root}/batches/{last['id']}/open",
        json={"quantity_was": last["quantity"], "expires_on": "2027-02-01"},
    )

    assert await summary(client, root, milk) == [
        ("3", "2027-01-05", None),
        # Opened ones first, and then the one that was added first.
        ("1", "2027-02-01", "2027-01-02"),
        ("2", "2027-02-01", None),
        ("4", "2027-02-01", None),
        ("1", None, None),
        ("4", None, None),
    ]


async def test_suggestions_start_from_today_in_the_household(
    client: AsyncClient, root: str, milk: int
) -> None:
    for expires_on in ("2026-12-30", "2027-01-04", "2027-01-20", None):
        await add(client, root, milk, expires_on=expires_on)

    answer = await stock(client, root, milk)

    assert (answer["today"], answer["suggested_expires_on"]) == ("2027-01-02", "2027-01-09")
    # Three days from now, but never later than the date that it has.
    assert [one["expires_on_if_opened"] for one in answer["batches"]] == [
        "2026-12-30",
        "2027-01-04",
        "2027-01-05",
        "2027-01-05",
    ]


async def test_without_a_usual_shelf_life_nothing_is_made_up(
    client: AsyncClient, root: str
) -> None:
    tea = (await post(client, f"{root}/products", name="Tea"))["id"]
    await add(client, root, tea, expires_on="2027-03-01")
    await add(client, root, tea)

    answer = await stock(client, root, tea)

    assert answer["suggested_expires_on"] is None
    assert [one["expires_on_if_opened"] for one in answer["batches"]] == ["2027-03-01", None]


@pytest.mark.parametrize(
    "change",
    [
        {"quantity": "0"},
        {"quantity": "1.000"},
        {"quantity": 1},
        {"expires_on": "2027-02-30"},
        {"expires_on": "0027-01-01"},
        {"expires_on": "2100-01-01"},
        {"expires_on": "2027-01-01T00:00:00"},
        # Both would be a moment, and so a day in UTC.
        {"expires_on": 1798800000},
        {"expires_on": "1798800000"},
        {"expires_on": ""},
        {"location_id": 0},
        {"location_id": 2**31},
        {"location_id": "1"},
    ],
)
async def test_invalid_values_are_refused(
    client: AsyncClient, root: str, milk: int, change: dict[str, object]
) -> None:
    batch = await add(client, root, milk)
    url = f"{root}/batches/{batch['id']}"

    created = await client.post(
        f"{root}/batches", json={"product_id": milk, "quantity": "1"} | change
    )
    changed = await client.patch(url, json=change)

    for resp in (created, changed):
        assert resp.status_code == 422
        assert resp.json()["detail"][0]["loc"][1] == next(iter(change))
    if "expires_on" in change:
        assert (
            await client.post(f"{url}/open", json={"quantity_was": "1"} | change)
        ).status_code == 422
    assert await summary(client, root, milk) == [("1", None, None)]


async def test_a_product_and_a_quantity_are_required(
    client: AsyncClient, root: str, milk: int
) -> None:
    for body in ({"product_id": milk}, {"quantity": "1"}):
        assert (await client.post(f"{root}/batches", json=body)).status_code == 422
    assert (await client.get(f"{root}/batches")).status_code == 422


async def test_an_update_changes_only_what_was_sent(
    client: AsyncClient, root: str, milk: int, fridge: dict
) -> None:
    created = await add(client, root, milk, "3", expires_on="2027-01-05", location_id=fridge["id"])
    cellar = await post(client, f"{root}/locations", name="Cellar")
    url = f"{root}/batches/{created['id']}"
    expected = dict(created)

    for body, change in (
        ({}, {}),
        ({"quantity": None, "opened": None}, {}),
        ({"quantity": "2.5", "quantity_was": "3"}, {"quantity": "2.5"}),
        ({"location_id": cellar["id"]}, {"location": cellar}),
        ({"expires_on": "2027-01-06"}, {"expires_on": "2027-01-06"}),
        ({"expires_on": None}, {"expires_on": None}),
        ({"location_id": None}, {"location": None}),
    ):
        expected |= change
        resp = await client.patch(url, json=body)
        assert (resp.status_code, resp.json()) == (200, expected)
    listed = (await stock(client, root, milk))["batches"]
    assert [{key: one[key] for key in expected} for one in listed] == [expected]


@pytest.mark.parametrize("was", [{}, {"quantity_was": None}, {"quantity_was": "4"}])
async def test_a_new_quantity_is_refused_when_the_old_one_was_another(
    client: AsyncClient, root: str, milk: int, was: dict[str, object]
) -> None:
    batch = await add(client, root, milk, "3")

    resp = await client.patch(
        f"{root}/batches/{batch['id']}",
        json={"quantity": "5", "expires_on": "2027-01-05"} | was,
    )

    assert (resp.status_code, resp.json()) == (409, {"detail": "The quantity has changed"})
    assert await summary(client, root, milk) == [("3", None, None)]


@pytest.mark.parametrize(
    ("quantity", "left", "opened"),
    [
        ("3", "2", "1"),
        ("1.01", "1", "0.01"),
        # The one that is not full has been opened already.
        ("2.5", "2", "0.5"),
        ("1", None, "1"),
        ("0.75", None, "0.75"),
    ],
)
async def test_opening_a_pack_keeps_the_total(
    client: AsyncClient,
    root: str,
    milk: int,
    fridge: dict,
    quantity: str,
    left: str | None,
    opened: str,
) -> None:
    batch = await add(
        client, root, milk, quantity, expires_on="2027-01-20", location_id=fridge["id"]
    )

    resp = await client.post(
        f"{root}/batches/{batch['id']}/open",
        json={"quantity_was": quantity, "expires_on": "2027-01-05"},
    )

    assert resp.status_code == 200
    pack = resp.json()
    assert (pack["id"] == batch["id"]) == (left is None)
    assert pack == batch | {
        "id": pack["id"],
        "quantity": opened,
        "expires_on": "2027-01-05",
        "opened_on": "2027-01-02",
    }
    rest = [] if left is None else [(left, "2027-01-20", None)]
    assert await summary(client, root, milk) == [(opened, "2027-01-05", "2027-01-02"), *rest]
    assert Decimal(opened) + Decimal(left or 0) == Decimal(quantity)


async def test_an_opened_pack_gets_the_date_that_somebody_saw(
    client: AsyncClient, root: str, milk: int
) -> None:
    batch = await add(client, root, milk, "2", expires_on="2027-01-20")
    url = f"{root}/batches/{batch['id']}/open"

    for missing in ({"quantity_was": "2"}, {"expires_on": None}):
        assert (await client.post(url, json=missing)).status_code == 422
    resp = await client.post(url, json={"quantity_was": "2", "expires_on": None})

    assert (resp.status_code, resp.json()["expires_on"]) == (200, None)


async def test_a_pack_is_not_opened_when_the_quantity_has_changed(
    client: AsyncClient, root: str, milk: int
) -> None:
    """The question said that the pack at 50% would be opened, and that one is gone."""
    batch = await add(client, root, milk, "2")

    resp = await client.post(
        f"{root}/batches/{batch['id']}/open", json={"quantity_was": "2.5", "expires_on": None}
    )

    assert resp.status_code == 409
    assert await summary(client, root, milk) == [("2", None, None)]


async def test_a_pack_is_opened_once(client: AsyncClient, root: str, milk: int) -> None:
    batch = await add(client, root, milk)
    url = f"{root}/batches/{batch['id']}/open"
    await client.post(url, json={"quantity_was": "1", "expires_on": "2027-01-05"})

    again = await client.post(url, json={"quantity_was": "1", "expires_on": "2027-01-09"})

    assert again.status_code == 409
    assert await summary(client, root, milk) == [("1", "2027-01-05", "2027-01-02")]


async def test_an_opened_pack_changes_like_any_other_but_stays_one_pack(
    client: AsyncClient, root: str, milk: int
) -> None:
    batch = await add(client, root, milk)
    url = f"{root}/batches/{batch['id']}"
    await client.post(f"{url}/open", json={"quantity_was": "1", "expires_on": "2027-01-05"})

    half = await client.patch(url, json={"quantity": "0.5", "quantity_was": "1"})
    assert (half.status_code, half.json()["opened_on"]) == (200, "2027-01-02")
    two = {"quantity": "2", "quantity_was": "0.5"}
    assert (await client.patch(url, json=two)).status_code == 409
    assert (await client.patch(url, json={"opened": True})).status_code == 422

    # Not opened after all.
    closed = await client.patch(url, json=two | {"opened": False})

    assert (closed.status_code, closed.json()["opened_on"]) == (200, None)
    assert await summary(client, root, milk) == [("2", "2027-01-05", None)]


async def test_removing_what_was_added_by_mistake(
    client: AsyncClient, root: str, milk: int
) -> None:
    batch = await add(client, root, milk)
    await add(client, root, milk, "2")
    url = f"{root}/batches/{batch['id']}"

    removed = await client.delete(url)

    assert (removed.status_code, removed.content) == (204, b"")
    assert await summary(client, root, milk) == [("2", None, None)]
    assert (await client.delete(url)).status_code == 404


async def test_removing_a_location_keeps_what_was_in_it(
    client: AsyncClient, root: str, milk: int, fridge: dict, home: Household
) -> None:
    cellar = await post(client, f"{root}/locations", name="Cellar")
    for quantity, place in (("1", fridge), ("2", fridge), ("3", cellar)):
        await add(client, root, milk, quantity, location_id=place["id"])
    assert (await client.get(f"{root}/locations")).json() == [
        fridge | {"batch_count": 2},
        cellar | {"batch_count": 1},
    ]

    assert (await client.delete(f"{root}/locations/{fridge['id']}")).status_code == 204

    batches = (await stock(client, root, milk))["batches"]
    assert [(one["quantity"], one["location"]) for one in batches] == [
        ("1", None),
        ("2", None),
        ("3", cellar),
    ]


async def test_an_archived_product_keeps_its_stock_but_gets_no_more(
    client: AsyncClient, root: str, milk: int
) -> None:
    batch = await add(client, root, milk, "2")
    product = f"{root}/products/{milk}"
    await client.patch(product, json={"is_archived": True})

    refused = await client.post(f"{root}/batches", json={"product_id": milk, "quantity": "1"})

    assert (refused.status_code, refused.json()) == (409, {"detail": "This product is archived"})
    # The food is still there, so it can be opened and corrected.
    url = f"{root}/batches/{batch['id']}"
    assert (
        await client.post(f"{url}/open", json={"quantity_was": "2", "expires_on": None})
    ).status_code == 200
    assert (await client.patch(url, json={"expires_on": "2027-01-05"})).status_code == 200
    await client.patch(product, json={"is_archived": False})
    assert await summary(client, root, milk) == [
        ("1", "2027-01-05", None),
        ("1", None, "2027-01-02"),
    ]


async def test_the_list_of_products_says_what_is_in_the_house(
    client: AsyncClient, root: str, milk: int
) -> None:
    await post(client, f"{root}/products", name="Tea")
    # Two, which must not put the product in the list twice.
    await add(client, root, milk)
    await add(client, root, milk)

    items = (await client.get(f"{root}/products")).json()["items"]

    assert [(one["name"], one["in_stock"]) for one in items] == [("Milk", True), ("Tea", False)]


async def every_request(client: AsyncClient, root: str, milk: int, batch: int) -> list[Response]:
    path = f"{root}/batches"
    return [
        await client.get(path, params={"product_id": milk}),
        await client.post(path, json={"product_id": milk, "quantity": "1"}),
        await client.patch(f"{path}/{batch}", json={"expires_on": "2027-01-05"}),
        await client.post(f"{path}/{batch}/open", json={"quantity_was": "1", "expires_on": None}),
        await client.delete(f"{path}/{batch}"),
    ]


async def test_another_household_does_not_exist(
    client: AsyncClient,
    root: str,
    milk: int,
    member: User,
    make_user: MakeUser,
    make_household: MakeHousehold,
    sign_in: SignIn,
) -> None:
    batch = await add(client, root, milk)
    stranger = await make_user("stranger@example.com", is_admin=True)
    await make_household(stranger)
    await sign_in(stranger)

    for resp in await every_request(client, root, milk, batch["id"]):
        assert (resp.status_code, resp.json()) == (404, {"detail": "Household not found"})
    await sign_in(member)
    assert await summary(client, root, milk) == [("1", None, None)]


async def test_everything_is_only_found_through_its_own_household(
    client: AsyncClient,
    root: str,
    milk: int,
    fridge: dict,
    member: User,
    make_household: MakeHousehold,
) -> None:
    """For somebody who is in both."""
    batch = await add(client, root, milk)
    cabin = f"/api/v1/households/{(await make_household(member, name='Cabin')).id}"
    wood = (await post(client, f"{cabin}/products", name="Wood"))["id"]
    theirs = await add(client, cabin, wood)

    details = [
        (resp.status_code, resp.json()["detail"])
        for resp in await every_request(client, cabin, milk, batch["id"])
    ]
    assert details == [(404, "Product not found")] * 2 + [(404, "Batch not found")] * 3

    # A location of the other household, for a product of this one.
    for resp in (
        await client.post(
            f"{cabin}/batches",
            json={"product_id": wood, "quantity": "1", "location_id": fridge["id"]},
        ),
        await client.patch(f"{cabin}/batches/{theirs['id']}", json={"location_id": fridge["id"]}),
    ):
        assert (resp.status_code, resp.json()) == (404, {"detail": "Location not found"})
    assert await summary(client, root, milk) == [("1", None, None)]
    assert (await stock(client, cabin, wood))["batches"][0]["location"] is None


@pytest.mark.parametrize("what", ["product", "location"])
async def test_the_database_refuses_something_of_another_household(
    home: Household,
    member: User,
    make_household: MakeHousehold,
    db_session: AsyncSession,
    what: str,
) -> None:
    other = await make_household(member, name="Cabin")
    at = {"product": home.id, "location": home.id, what: other.id}
    product = Product(household_id=at["product"], name="Milk")
    location = Location(household_id=at["location"], name="Fridge")
    db_session.add_all([product, location])
    await db_session.flush()

    db_session.add(
        Batch(
            household_id=home.id,
            product_id=product.id,
            location_id=location.id,
            quantity=Decimal(1),
            unit=PACK,
        )
    )
    with pytest.raises(IntegrityError, match=f"fk_batches_{what}"):
        await db_session.flush()


@pytest.mark.parametrize(
    ("quantity", "opened_on", "constraint"),
    [("0", None, "quantity_positive"), ("1.01", TODAY, "opened_is_one_pack")],
)
async def test_the_database_refuses_an_impossible_quantity(
    client: AsyncClient,
    root: str,
    milk: int,
    db_session: AsyncSession,
    quantity: str,
    opened_on: date | None,
    constraint: str,
) -> None:
    await add(client, root, milk)
    batch = (await db_session.scalars(select(Batch))).one()

    batch.quantity, batch.opened_on = Decimal(quantity), opened_on
    with pytest.raises(IntegrityError, match=constraint):
        await db_session.flush()


async def test_batches_need_a_session(client: AsyncClient, root: str, milk: int) -> None:
    batch = await add(client, root, milk)
    client.cookies.clear()

    for resp in await every_request(client, root, milk, batch["id"]):
        assert resp.status_code == 401


@pytest.mark.parametrize(("unknown", "code"), [(999_999, 404), (0, 422), (2**31, 422)])
async def test_what_does_not_exist(
    client: AsyncClient, root: str, milk: int, unknown: int, code: int
) -> None:
    for resp in await every_request(client, root, unknown, unknown):
        assert resp.status_code == code


async def test_deleting_a_household_deletes_its_batches(
    client: AsyncClient,
    root: str,
    milk: int,
    member: User,
    make_household: MakeHousehold,
    db_session: AsyncSession,
) -> None:
    await add(client, root, milk)
    mine = await make_household(member, name="Mine")
    own = f"/api/v1/households/{mine.id}"
    product = (await post(client, f"{own}/products", name="Wood"))["id"]
    place = (await post(client, f"{own}/locations", name="Shed"))["id"]
    await add(client, own, product, "2", location_id=place)

    assert (await client.post(f"{own}/delete", json={"name": "Mine"})).status_code == 204

    left = await db_session.scalars(select(Batch.product_id))
    assert left.all() == [milk]


@pytest.mark.parametrize(
    ("timezone", "day"), [("Europe/Amsterdam", TODAY), ("UTC", TODAY - timedelta(days=1))]
)
def test_today_depends_on_the_timezone(timezone: str, day: date) -> None:
    assert households.today_in(Household(name="Home", timezone=timezone)) == day
