from datetime import UTC, datetime

import pytest
from httpx import AsyncClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncEngine

from app.core import households
from app.models import Household, User
from tests.conftest import MakeHousehold, MakeUser, SignIn, post

# In Amsterdam, where the household is, it is the 2nd already.
NOW = datetime(2027, 1, 1, 23, 30, tzinfo=UTC)


@pytest.fixture(autouse=True)
def _clock(monkeypatch: pytest.MonkeyPatch) -> None:
    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):  # type: ignore[no-untyped-def]
            return NOW.astimezone(tz)

    monkeypatch.setattr(households, "datetime", Clock)


@pytest.fixture
async def cellar(client: AsyncClient, root: str, fridge: dict) -> dict:
    """Added after the fridge, although its name comes first."""
    return await post(client, f"{root}/locations", name="Cellar")


async def add(client: AsyncClient, root: str, name: str, *packs: dict, archived: bool = False):  # type: ignore[no-untyped-def]
    """A product with these packs. Without any it is not in the house."""
    product = await post(client, f"{root}/products", name=name)
    for one in packs:
        await post(client, f"{root}/batches", product_id=product["id"], **one)
    if archived:
        resp = await client.patch(f"{root}/products/{product['id']}", json={"is_archived": True})
        assert resp.status_code == 200
    return product["id"]


async def pantry(client: AsyncClient, root: str, **params: object) -> dict:
    resp = await client.get(f"{root}/pantry", params=params)
    assert resp.status_code == 200, resp.text
    return resp.json()


async def names(client: AsyncClient, root: str, **params: object) -> list[str]:
    page = await pantry(client, root, **params)
    found = [item["name"] for item in page["items"]]
    assert page["total"] == len(found)
    return found


async def one(client: AsyncClient, root: str, **params: object) -> dict:
    (item,) = (await pantry(client, root, **params))["items"]
    return item


def packs(quantity: str = "1", location: dict | None = None, expires_on: str | None = None) -> dict:
    return {
        "quantity": quantity,
        "location_id": location["id"] if location else None,
        "expires_on": expires_on,
    }


async def test_an_empty_household(client: AsyncClient, root: str) -> None:
    assert await pantry(client, root) == {
        "items": [],
        "total": 0,
        "page": 1,
        "page_size": 100,
        # The day in the household. In UTC it is still the 1st.
        "today": "2027-01-02",
        "in_total": 0,
        "out_total": 0,
        "archived_total": 0,
        "expired_total": 0,
        "soon_total": 0,
    }


async def test_a_product_has_an_exact_total_its_first_date_and_every_place(
    client: AsyncClient, root: str, fridge: dict, cellar: dict
) -> None:
    product_id = await add(
        client,
        root,
        "Milk",
        packs("2.1", cellar, "2027-02-01"),
        packs("0.2", fridge, "2027-01-05"),
        packs("6", None),
        packs("1", cellar, "2026-12-31"),
    )

    assert await one(client, root) == {
        "id": product_id,
        "name": "Milk",
        "is_archived": False,
        "quantity": "9.3",
        "parts": ["0.2", "0.1"],
        # Not the one that goes first, which is a started pack.
        "first_expires_on": "2026-12-31",
        # In the order of the list of locations.
        "locations": [fridge, cellar],
        "has_no_location": True,
    }


@pytest.mark.parametrize(
    ("quantities", "total", "parts"),
    [
        (["2.5"], "2.5", ["0.5"]),
        # Not one full pack.
        (["0.5", "0.5"], "1", ["0.5", "0.5"]),
        # Not two packs and one at 75%.
        (["2", "0.25", "0.5"], "2.75", ["0.5", "0.25"]),
        (["1.99", "0.01"], "2", ["0.99", "0.01"]),
        (["99999.99", "99999.99"], "199999.98", ["0.99", "0.99"]),
        (["3"], "3", []),
    ],
)
async def test_every_pack_that_is_not_full_is_named(
    client: AsyncClient, root: str, quantities: list[str], total: str, parts: list[str]
) -> None:
    await add(client, root, "Milk", *(packs(quantity) for quantity in quantities))

    item = await one(client, root)

    assert (item["quantity"], item["parts"]) == (total, parts)


async def test_a_total_over_several_places_is_exact(
    client: AsyncClient, root: str, fridge: dict, cellar: dict
) -> None:
    await add(client, root, "Milk", packs("0.1", fridge), packs("0.2", cellar))

    # Floats would make 0.30000000000000004 of it.
    assert (await one(client, root))["quantity"] == "0.3"


async def test_an_opened_pack_counts_for_what_is_in_it(
    client: AsyncClient, root: str, milk: int
) -> None:
    batch = await post(client, f"{root}/batches", product_id=milk, quantity="2.5")
    opening = {"quantity_was": "2.5", "expires_on": "2027-01-04"}
    assert (await client.post(f"{root}/batches/{batch['id']}/open", json=opening)).is_success
    opening["quantity_was"] = "2"
    assert (await client.post(f"{root}/batches/{batch['id']}/open", json=opening)).is_success

    item = await one(client, root)

    # Of the two opened packs one is still full.
    assert (item["quantity"], item["parts"]) == ("2.5", ["0.5"])
    assert item["first_expires_on"] == "2027-01-04"


async def test_a_location_shows_only_what_is_in_it(
    client: AsyncClient, root: str, fridge: dict, cellar: dict
) -> None:
    await add(
        client,
        root,
        "Milk",
        packs("1.5", fridge, "2027-01-09"),
        packs("2", fridge, "2027-01-08"),
        packs("0.25", cellar, "2026-12-31"),
        packs("3"),
    )
    await add(client, root, "Wine", packs("6", cellar))
    await add(client, root, "Salt")

    assert await names(client, root, location=fridge["id"]) == ["Milk"]
    item = await one(client, root, location=fridge["id"])
    assert (item["quantity"], item["parts"]) == ("3.5", ["0.5"])
    assert item["first_expires_on"] == "2027-01-08"
    # Where the rest is.
    assert (item["locations"], item["has_no_location"]) == ([fridge, cellar], True)

    assert await names(client, root, location=cellar["id"]) == ["Milk", "Wine"]
    page = await pantry(client, root, location=cellar["id"])
    assert (page["in_total"], page["out_total"]) == (2, 1)


async def test_packs_without_a_location_can_be_found(
    client: AsyncClient, root: str, fridge: dict
) -> None:
    await add(client, root, "Apples", packs("4", None, "2027-01-20"), packs("1", fridge))
    await add(client, root, "Milk", packs("1", fridge))
    await add(client, root, "Salt")

    assert await names(client, root, location="none") == ["Apples"]
    item = await one(client, root, location="none")
    assert (item["quantity"], item["first_expires_on"]) == ("4", "2027-01-20")
    assert (item["locations"], item["has_no_location"]) == ([fridge], True)


async def test_an_empty_location(client: AsyncClient, root: str, fridge: dict) -> None:
    await add(client, root, "Apples", packs())

    assert await names(client, root, location=fridge["id"]) == []


async def test_what_is_used_up_is_only_there_for_who_asks(client: AsyncClient, root: str) -> None:
    await add(client, root, "Milk", packs())
    await add(client, root, "Salt")
    rice = await add(client, root, "Rice", packs())
    use = {
        "product_id": rice,
        "kind": "used",
        "quantity": "1",
        "request_id": "7a1f0c52-5a57-4c53-9a50-0d0c1f6b7a11",
    }
    assert (await client.post(f"{root}/stock-changes", json=use)).is_success

    assert await names(client, root) == ["Milk"]
    assert await names(client, root, stock="out") == ["Rice", "Salt"]
    assert await names(client, root, stock="any") == ["Milk", "Rice", "Salt"]
    item = (await pantry(client, root, stock="out"))["items"][0]
    assert item == {
        "id": rice,
        "name": "Rice",
        "is_archived": False,
        "quantity": None,
        "parts": [],
        "first_expires_on": None,
        "locations": [],
        "has_no_location": False,
    }


async def test_an_archived_product_is_there_while_some_of_it_is_left(
    client: AsyncClient, root: str, fridge: dict
) -> None:
    await add(client, root, "Oat drink", packs("1", fridge), archived=True)
    await add(client, root, "Old tea", archived=True)
    await add(client, root, "Salt")

    assert await names(client, root) == ["Oat drink"]
    assert (await one(client, root))["is_archived"] is True
    assert await names(client, root, location=fridge["id"]) == ["Oat drink"]
    assert await names(client, root, stock="out") == ["Salt"]
    assert await names(client, root, stock="any") == ["Oat drink", "Salt"]
    page = await pantry(client, root)
    # As long as the list of what is archived.
    assert (page["in_total"], page["out_total"], page["archived_total"]) == (1, 1, 2)


async def test_a_search_says_what_there_is_elsewhere(
    client: AsyncClient, root: str, fridge: dict, cellar: dict
) -> None:
    await add(client, root, "Caffè macinato", packs("1", cellar))
    await add(client, root, "Decaffeinated")
    await add(client, root, "Caffe in grani", archived=True)
    await add(client, root, "Milk", packs("1", fridge))

    assert await names(client, root, search="CAFFE") == ["Caffè macinato"]
    assert await names(client, root, search="caffè", stock="any") == [
        "Caffè macinato",
        "Decaffeinated",
    ]
    page = await pantry(client, root, search="caffe", location=fridge["id"])
    assert page["items"] == []
    assert [page[key] for key in ("total", "in_total", "out_total", "archived_total")] == [
        0,
        1,
        1,
        1,
    ]


async def test_it_comes_in_pages_over_everything(
    client: AsyncClient, root: str, fridge: dict
) -> None:
    for name in ("Zucchini", "apples", "Éclairs", "Bread", "Eggs", "Ham"):
        await add(client, root, name, packs("2", fridge))
    await add(client, root, "Cheese")

    pages = [await pantry(client, root, page=page, page_size=2) for page in (1, 2, 3, 4)]

    # An accent does not send a name to the end, and neither does a capital.
    assert [[item["name"] for item in page["items"]] for page in pages] == [
        ["apples", "Bread"],
        ["Éclairs", "Eggs"],
        ["Ham", "Zucchini"],
        [],
    ]
    assert {page["total"] for page in pages} == {6}
    assert all(item["quantity"] == "2" for page in pages for item in page["items"])
    # Also what is not on the first page.
    last = await pantry(client, root, search="zucc", location=fridge["id"], page_size=2)
    assert [item["name"] for item in last["items"]] == ["Zucchini"]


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
            await add(client, root, f"Product {number}", packs("1", fridge), packs("0.5"))
            if number in (1, 7):
                seen.clear()
                assert len((await pantry(client, root))["items"]) == number
                amounts.append(len(seen))
    finally:
        event.remove(test_engine.sync_engine, "before_cursor_execute", count)

    assert amounts[0] == amounts[1] > 0


@pytest.mark.parametrize(
    "params",
    [
        {"page": 0},
        {"page_size": 101},
        {"search": "a\x00"},
        {"stock": "some"},
        {"location": "0"},
        {"location": "fridge"},
        {"location": 2**31},
    ],
)
async def test_it_refuses_what_makes_no_sense(
    client: AsyncClient, root: str, params: dict[str, object]
) -> None:
    assert (await client.get(f"{root}/pantry", params=params)).status_code == 422


async def test_another_household_gives_nothing_away(
    client: AsyncClient,
    root: str,
    fridge: dict,
    make_user: MakeUser,
    make_household: MakeHousehold,
    sign_in: SignIn,
) -> None:
    await add(client, root, "Milk", packs("1", fridge))
    await add(client, root, "Salt")
    await add(client, root, "Tea", archived=True)
    stranger = await make_user("stranger@example.com", is_admin=True)
    own = f"/api/v1/households/{(await make_household(stranger)).id}"
    await sign_in(stranger)

    resp = await client.get(f"{root}/pantry")
    assert (resp.status_code, resp.json()) == (404, {"detail": "Household not found"})
    # Nor through a household of their own, where the counts are their own too.
    page = await pantry(client, own, stock="any")
    assert page["items"] == []
    assert (page["in_total"], page["out_total"], page["archived_total"]) == (0, 0, 0)
    theirs, unknown = [
        await client.get(f"{own}/pantry", params={"location": location})
        for location in (fridge["id"], 999_999)
    ]
    assert theirs.status_code == unknown.status_code == 404
    assert theirs.json() == unknown.json() == {"detail": "Location not found"}


async def test_somebody_in_two_households_sees_each_by_itself(
    client: AsyncClient, root: str, member: User, home: Household, make_household: MakeHousehold
) -> None:
    other = f"/api/v1/households/{(await make_household(member, name='Cabin')).id}"
    await add(client, root, "Milk", packs("1"))
    await add(client, other, "Milk", packs("5"))

    assert (await one(client, root))["quantity"] == "1"
    assert (await one(client, other))["quantity"] == "5"


async def test_it_needs_a_session(client: AsyncClient, root: str) -> None:
    client.cookies.clear()
    assert (await client.get(f"{root}/pantry")).status_code == 401
