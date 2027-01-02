import logging
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from httpx import AsyncClient, Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Batch, BatchState, Household, StockChange, User
from tests.conftest import MakeHousehold, MakeUser, SignIn, post
from tests.test_batches import add, stock


def request(product_id: int, quantity: str, **fields: object) -> dict[str, object]:
    return {
        "product_id": product_id,
        "quantity": quantity,
        "kind": "used",
        "request_id": str(uuid4()),
    } | fields


def picked(batch: dict) -> dict[str, object]:
    return {"id": batch["id"], "quantity_was": batch["quantity"]}


async def use(
    client: AsyncClient, root: str, product_id: int, quantity: str, **fields: object
) -> dict:
    return await post(client, f"{root}/stock-changes", **request(product_id, quantity, **fields))


async def undo(client: AsyncClient, root: str, change_id: int) -> Response:
    return await client.post(f"{root}/stock-changes/{change_id}/undo")


async def history(client: AsyncClient, root: str, product_id: int, **params: object) -> dict:
    resp = await client.get(f"{root}/stock-changes", params={"product_id": product_id, **params})
    assert resp.status_code == 200, resp.text
    return resp.json()


async def left(client: AsyncClient, root: str, product_id: int) -> list[str]:
    return [one["quantity"] for one in (await stock(client, root, product_id))["batches"]]


async def open_pack(
    client: AsyncClient, root: str, batch: dict, expires_on: str | None = None
) -> dict:
    resp = await client.post(
        f"{root}/batches/{batch['id']}/open",
        json={"quantity_was": batch["quantity"], "expires_on": expires_on},
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


async def test_half_a_pack_leaves_exactly_the_other_half(
    client: AsyncClient, root: str, milk: int, db_session: AsyncSession, member: User
) -> None:
    await add(client, root, milk)

    change = await use(client, root, milk, "0.5")

    assert change == {
        "id": change["id"],
        "kind": "used",
        "quantity": "0.5",
        "quantity_before": "1",
        "quantity_after": "0.5",
        "at": change["at"],
        "by": {"id": member.id, "first_name": "Test", "last_name": "Member"},
        "is_undone": False,
        "undone_by": None,
        "can_undo": True,
    }
    batch = (await db_session.scalars(select(Batch))).one()
    await db_session.refresh(batch)
    # And nobody is asked whether that opened it.
    assert (batch.quantity, batch.opened_on) == (Decimal("0.5"), None)

    await use(client, root, milk, "0.5")
    assert await left(client, root, milk) == []


async def test_many_small_parts_stay_exact(client: AsyncClient, root: str, milk: int) -> None:
    await add(client, root, milk)
    for _ in range(9):
        await use(client, root, milk, "0.11")

    assert await left(client, root, milk) == ["0.01"]


@pytest.mark.parametrize(
    ("quantity", "rest"),
    [
        # A started pack goes first, although a closed one expires earlier. Of two, the one that
        # expires first.
        ("0.25", {"10": "2.25", "20": "0.5", "4": "2", None: "1"}),
        ("0.5", {"10": "2", "20": "0.5", "4": "2", None: "1"}),
        ("0.75", {"10": "2", "20": "0.25", "4": "2", None: "1"}),
        # Every started pack, and then the closed ones by date: not the full ones next to the half.
        ("1", {"10": "2", "4": "2", None: "1"}),
        ("2.5", {"10": "2", "4": "0.5", None: "1"}),
        ("3", {"10": "2", None: "1"}),
        ("4.5", {"10": "0.5", None: "1"}),
        ("5.25", {None: "0.75"}),
        ("6", {}),
    ],
)
async def test_using_goes_on_in_the_next_batch(
    client: AsyncClient, root: str, milk: int, quantity: str, rest: dict[str | None, str]
) -> None:
    async def by_day() -> dict[str | None, str]:
        batches = (await stock(client, root, milk))["batches"]
        return {
            one["expires_on"] and one["expires_on"][-2:].lstrip("0"): one["quantity"]
            for one in batches
        }

    await add(client, root, milk, "1")
    await add(client, root, milk, "2", expires_on="2027-01-04")
    await add(client, root, milk, "2.5", expires_on="2027-01-10")
    opened = await open_pack(client, root, await add(client, root, milk), "2027-01-20")
    await client.patch(
        f"{root}/batches/{opened['id']}", json={"quantity": "0.5", "quantity_was": "1"}
    )
    assert list(await by_day()) == ["10", "20", "4", None]

    change = await use(client, root, milk, quantity)

    assert change["quantity"] == quantity
    assert await by_day() == rest


async def test_without_a_date_goes_last(client: AsyncClient, root: str, milk: int) -> None:
    await add(client, root, milk, "3")
    await add(client, root, milk, "2", expires_on="2027-01-10")

    await use(client, root, milk, "2")

    assert await left(client, root, milk) == ["3"]


async def test_more_than_there_is(client: AsyncClient, root: str, milk: int) -> None:
    first = await add(client, root, milk, "1.5")
    await add(client, root, milk, "1")

    for quantity, batch, available in (("2.51", None, "2.5"), ("1.51", picked(first), "1.5")):
        resp = await client.post(f"{root}/stock-changes", json=request(milk, quantity, batch=batch))
        assert (resp.status_code, resp.json()) == (
            409,
            {"detail": "There is not that much in the house", "available": available},
        )
    assert await left(client, root, milk) == ["1.5", "1"]
    assert (await history(client, root, milk))["total"] == 2


async def test_nothing_in_the_house(client: AsyncClient, root: str, milk: int) -> None:
    resp = await client.post(f"{root}/stock-changes", json=request(milk, "1"))

    assert (resp.status_code, resp.json()["available"]) == (409, "0")


async def test_a_picked_batch_is_the_only_one(client: AsyncClient, root: str, milk: int) -> None:
    await add(client, root, milk, "1", expires_on="2027-01-04")
    later = await add(client, root, milk, "2")

    await use(client, root, milk, "1.5", batch=picked(later))
    stale = await client.post(
        f"{root}/stock-changes", json=request(milk, "0.5", batch=picked(later))
    )

    assert (stale.status_code, stale.json()) == (
        409,
        {"detail": "The quantity has changed", "available": None},
    )
    assert await left(client, root, milk) == ["0.5", "1"]


async def test_throwing_away_is_not_using(client: AsyncClient, root: str, milk: int) -> None:
    await add(client, root, milk, "2")

    await use(client, root, milk, "1", kind="thrown_away")
    await use(client, root, milk, "1")

    items = (await history(client, root, milk))["items"]
    assert [(one["kind"], one["quantity"]) for one in items] == [
        ("used", "1"),
        ("thrown_away", "1"),
        ("added", "2"),
    ]


async def test_the_same_request_twice_uses_something_once(
    client: AsyncClient, root: str, milk: int
) -> None:
    await add(client, root, milk, "3")
    body = request(milk, "1")

    answers = [await client.post(f"{root}/stock-changes", json=body) for _ in range(2)]

    assert [one.status_code for one in answers] == [201, 201]
    assert answers[0].json() == answers[1].json()
    assert await left(client, root, milk) == ["2"]
    # Somebody who really uses another one.
    await use(client, root, milk, "1")
    assert await left(client, root, milk) == ["1"]


async def test_a_request_id_says_nothing_about_another_product(
    client: AsyncClient, root: str, milk: int
) -> None:
    tea = (await post(client, f"{root}/products", name="Tea"))["id"]
    body = request(milk, "1")
    for product in (milk, tea):
        await add(client, root, product)
        resp = await client.post(f"{root}/stock-changes", json=body | {"product_id": product})
        assert resp.status_code == 201
        assert await left(client, root, product) == []


@pytest.mark.parametrize(
    "change",
    [
        {"product_id": 0},
        {"kind": "corrected"},
        {"quantity": "0"},
        {"quantity": "1.000"},
        {"quantity": 1},
        {"batch": {"id": 1}},
        {"request_id": "1"},
        {"request_id": None},
    ],
)
async def test_invalid_values_are_refused(
    client: AsyncClient, root: str, milk: int, change: dict[str, object]
) -> None:
    await add(client, root, milk)

    resp = await client.post(f"{root}/stock-changes", json=request(milk, "1") | change)

    assert resp.status_code == 422
    assert resp.json()["detail"][0]["loc"][1] == next(iter(change))


async def test_every_change_is_in_the_history(
    client: AsyncClient, root: str, milk: int, fridge: dict
) -> None:
    batch = await add(client, root, milk, "3")
    url = f"{root}/batches/{batch['id']}"
    await client.patch(url, json={"quantity": "2", "quantity_was": "3"})
    await client.patch(url, json={"location_id": fridge["id"]})
    # Nothing of this is different.
    await client.patch(url, json={"quantity": "2", "quantity_was": "2"})
    await client.patch(url, json={"location_id": fridge["id"], "expires_on": None})
    await open_pack(client, root, batch | {"quantity": "2"})
    await client.patch(url, json={"quantity": "5", "quantity_was": "1", "expires_on": "2027-01-09"})
    await client.delete(url)

    items = (await history(client, root, milk))["items"]
    assert [
        (one["kind"], one["quantity_before"], one["quantity_after"], one["quantity"])
        for one in items
    ] == [
        ("removed", "5", "0", "5"),
        ("corrected", "1", "5", "4"),
        ("opened", "2", "2", "0"),
        ("edited", "2", "2", "0"),
        ("corrected", "3", "2", "1"),
        ("added", "0", "3", "3"),
    ]


async def test_undoing_step_by_step_brings_back_everything(
    client: AsyncClient, root: str, milk: int, fridge: dict, member: User
) -> None:
    async def now() -> list[dict]:
        return (await stock(client, root, milk))["batches"]

    async def correct(batch: dict, **body: object) -> None:
        resp = await client.patch(f"{root}/batches/{batch['id']}", json=body)
        assert resp.status_code == 200, resp.text

    seen = [await now()]
    first = await add(client, root, milk, "3", expires_on="2027-01-20", location_id=fridge["id"])
    seen.append(await now())
    await add(client, root, milk, "2", expires_on="2027-01-10")
    seen.append(await now())
    opened = await open_pack(client, root, first, "2027-01-05")
    seen.append(await now())
    await correct(opened, expires_on=None, location_id=None, opened=False)
    seen.append(await now())
    await correct(opened, quantity="0.5", quantity_was="1")
    seen.append(await now())
    # From three batches, and two of them are gone after it.
    await use(client, root, milk, "4")
    assert await left(client, root, milk) == ["0.5"]
    seen.append(await now())
    await use(client, root, milk, "0.5", kind="thrown_away")
    assert await now() == []

    for before in reversed(seen):
        last = (await stock(client, root, milk))["last_change"]
        while last["is_undone"]:
            items = (await history(client, root, milk))["items"]
            last = next(one for one in items if one["can_undo"])
        resp = await undo(client, root, last["id"])
        assert resp.status_code == 200, resp.text
        assert resp.json() == last | {
            "is_undone": True,
            "undone_by": {"id": member.id, "first_name": "Test", "last_name": "Member"},
            "can_undo": False,
        }
        assert await now() == before
    items = (await history(client, root, milk))["items"]
    assert [one["is_undone"] for one in items] == [True] * 7
    assert not any(one["can_undo"] for one in items)


async def test_undoing_brings_back_an_opened_pack(
    client: AsyncClient, root: str, milk: int, fridge: dict
) -> None:
    batch = await add(client, root, milk, "1", location_id=fridge["id"])
    await open_pack(client, root, batch, "2027-01-05")
    before = (await stock(client, root, milk))["batches"]
    change = await use(client, root, milk, "1")

    await undo(client, root, change["id"])

    assert (await stock(client, root, milk))["batches"] == before
    assert (before[0]["opened_on"], before[0]["location"]) != (None, None)


async def test_only_the_last_change_can_be_undone(
    client: AsyncClient, root: str, milk: int
) -> None:
    await add(client, root, milk, "5")
    used = await use(client, root, milk, "1")
    later = await use(client, root, milk, "2")

    refused = await undo(client, root, used["id"])

    assert (refused.status_code, refused.json()) == (
        409,
        {"detail": "This is no longer the last change"},
    )
    assert await left(client, root, milk) == ["2"]
    assert [one["can_undo"] for one in (await history(client, root, milk))["items"]] == [
        True,
        False,
        False,
    ]
    # Once that one is undone, this is the last one again.
    await undo(client, root, later["id"])
    assert (await undo(client, root, used["id"])).status_code == 200
    assert await left(client, root, milk) == ["5"]


async def test_another_product_does_not_count(client: AsyncClient, root: str, milk: int) -> None:
    tea = (await post(client, f"{root}/products", name="Tea"))["id"]
    await add(client, root, milk, "2")
    change = await use(client, root, milk, "1")
    await add(client, root, tea)

    assert (await undo(client, root, change["id"])).status_code == 200
    assert await left(client, root, milk) == ["2"]


async def test_undoing_twice_undoes_once(client: AsyncClient, root: str, milk: int) -> None:
    await add(client, root, milk, "5")
    await use(client, root, milk, "1")
    change = await use(client, root, milk, "1")

    answers = [await undo(client, root, change["id"]) for _ in range(2)]

    assert [one.status_code for one in answers] == [200, 200]
    assert answers[0].json() == answers[1].json()
    assert await left(client, root, milk) == ["4"]


async def test_everybody_in_the_household_can_undo(
    client: AsyncClient,
    root: str,
    milk: int,
    member: User,
    db_session: AsyncSession,
    sign_in: SignIn,
) -> None:
    await add(client, root, milk, "2")
    change = await use(client, root, milk, "1")
    owner = await db_session.scalar(select(User).where(User.email == "owner@example.com"))
    assert owner is not None
    await sign_in(owner)

    undone = (await undo(client, root, change["id"])).json()

    assert (undone["by"]["id"], undone["undone_by"]["id"]) == (member.id, owner.id)
    assert "@" not in str(await history(client, root, milk))


async def test_a_removed_location_does_not_come_back(
    client: AsyncClient, root: str, milk: int, fridge: dict
) -> None:
    await add(client, root, milk, "2", location_id=fridge["id"])
    change = await use(client, root, milk, "2")
    await client.delete(f"{root}/locations/{fridge['id']}")

    assert (await undo(client, root, change["id"])).status_code == 200

    batches = (await stock(client, root, milk))["batches"]
    assert [(one["quantity"], one["location"]) for one in batches] == [("2", None)]


async def test_an_archived_product_can_be_used_and_undone(
    client: AsyncClient, root: str, milk: int
) -> None:
    await add(client, root, milk, "1")
    await client.patch(f"{root}/products/{milk}", json={"is_archived": True})

    change = await use(client, root, milk, "1")
    assert (await undo(client, root, change["id"])).status_code == 200

    assert await left(client, root, milk) == ["1"]


async def test_the_history_has_pages(client: AsyncClient, root: str, milk: int) -> None:
    await add(client, root, milk, "9")
    for quantity in ("1", "2", "3"):
        await use(client, root, milk, quantity)

    pages = [await history(client, root, milk, page=page, page_size=3) for page in (1, 2, 3)]

    assert [[one["quantity"] for one in page["items"]] for page in pages] == [
        ["3", "2", "1"],
        ["9"],
        [],
    ]
    assert {page["total"] for page in pages} == {4}
    for params in ({"page": 0}, {"page_size": 101}):
        resp = await client.get(f"{root}/stock-changes", params={"product_id": milk, **params})
        assert resp.status_code == 422


async def test_the_moment_is_in_the_timezone_of_the_household(
    client: AsyncClient, root: str, milk: int, db_session: AsyncSession
) -> None:
    await add(client, root, milk)
    change = (await db_session.scalars(select(StockChange))).one()
    change.created_at = datetime(2027, 1, 1, 23, 30, tzinfo=UTC)
    await db_session.commit()

    assert (await stock(client, root, milk))["last_change"]["at"] == "2027-01-02T00:30:00+01:00"


async def test_a_product_without_any_change(client: AsyncClient, root: str, milk: int) -> None:
    assert (await stock(client, root, milk))["last_change"] is None
    assert await history(client, root, milk) == {
        "items": [],
        "total": 0,
        "page": 1,
        "page_size": 50,
    }


async def test_nothing_of_it_goes_to_the_audit_log(
    client: AsyncClient, root: str, milk: int, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.INFO, logger="app"):
        await add(client, root, milk)
        await undo(client, root, (await use(client, root, milk, "1"))["id"])

    assert [one for one in caplog.records if one.name.startswith("app")] == []


async def every_request(client: AsyncClient, root: str, milk: int, change: int) -> list[Response]:
    path = f"{root}/stock-changes"
    return [
        await client.get(path, params={"product_id": milk}),
        await client.post(path, json=request(milk, "1")),
        await undo(client, root, change),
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
    await add(client, root, milk, "3")
    change = await use(client, root, milk, "1")
    stranger = await make_user("stranger@example.com", is_admin=True)
    await make_household(stranger)
    await sign_in(stranger)

    for resp in await every_request(client, root, milk, change["id"]):
        assert (resp.status_code, resp.json()) == (404, {"detail": "Household not found"})
    await sign_in(member)
    assert await left(client, root, milk) == ["2"]


async def test_everything_is_only_found_through_its_own_household(
    client: AsyncClient, root: str, milk: int, member: User, make_household: MakeHousehold
) -> None:
    """For somebody who is in both."""
    batch = await add(client, root, milk, "3")
    change = await use(client, root, milk, "1")
    cabin = f"/api/v1/households/{(await make_household(member, name='Cabin')).id}"
    wood = (await post(client, f"{cabin}/products", name="Wood"))["id"]
    await add(client, cabin, wood)

    details = [
        (resp.status_code, resp.json()["detail"])
        for resp in await every_request(client, cabin, milk, change["id"])
    ]
    assert details == [(404, "Product not found")] * 2 + [(404, "Change not found")]
    # A batch of another product.
    resp = await client.post(
        f"{cabin}/stock-changes",
        json=request(wood, "1", batch={"id": batch["id"], "quantity_was": "2"}),
    )
    assert (resp.status_code, resp.json()) == (404, {"detail": "Batch not found"})
    assert await left(client, root, milk) == ["2"]
    assert await left(client, cabin, wood) == ["1"]


async def test_changes_need_a_session(client: AsyncClient, root: str, milk: int) -> None:
    client.cookies.clear()
    for resp in await every_request(client, root, milk, 1):
        assert resp.status_code == 401


@pytest.mark.parametrize(("unknown", "code"), [(999_999, 404), (0, 422), (2**31, 422)])
async def test_what_does_not_exist(
    client: AsyncClient, root: str, milk: int, unknown: int, code: int
) -> None:
    for resp in await every_request(client, root, unknown, unknown):
        assert resp.status_code == code


async def test_deleting_a_household_deletes_its_history(
    client: AsyncClient,
    root: str,
    milk: int,
    member: User,
    make_household: MakeHousehold,
    db_session: AsyncSession,
) -> None:
    await add(client, root, milk)
    mine: Household = await make_household(member, name="Mine")
    own = f"/api/v1/households/{mine.id}"
    product = (await post(client, f"{own}/products", name="Wood"))["id"]
    place = (await post(client, f"{own}/locations", name="Shed"))["id"]
    await add(client, own, product, "2", location_id=place)
    await use(client, own, product, "1")

    assert (await client.post(f"{own}/delete", json={"name": "Mine"})).status_code == 204

    for model in (StockChange, BatchState):
        assert await db_session.scalar(select(func.count()).select_from(model)) == 1


async def test_somebody_who_is_gone_leaves_the_history(
    client: AsyncClient, root: str, milk: int, member: User, db_session: AsyncSession
) -> None:
    await add(client, root, milk)
    change = (await db_session.scalars(select(StockChange))).one()
    change.user_id = None
    change.created_at -= timedelta(days=1)
    await db_session.commit()

    assert (await history(client, root, milk))["items"][0]["by"] is None
