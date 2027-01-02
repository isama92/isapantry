from datetime import timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy import event, func, select, update
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.api.v1 import shopping_list
from app.models import Household, ShoppingItem, StockChange, User
from tests.conftest import MakeHousehold, MakeUser, SignIn, post


@pytest.fixture
def url(root: str) -> str:
    return f"{root}/shopping-list"


async def product(
    client: AsyncClient, root: str, name: str = "Milk", minimum: str | None = None, *packs: str
) -> int:
    """With these packs in the house."""
    made = await post(client, f"{root}/products", name=name, minimum_stock=minimum)
    for quantity in packs:
        await add_packs(client, root, made["id"], quantity)
    return made["id"]


async def add_packs(client: AsyncClient, root: str, product_id: int, quantity: str) -> int:
    return (await post(client, f"{root}/batches", product_id=product_id, quantity=quantity))["id"]


async def use(client: AsyncClient, root: str, product_id: int, quantity: str) -> int:
    change = await post(
        client,
        f"{root}/stock-changes",
        product_id=product_id,
        kind="used",
        quantity=quantity,
        request_id=str(uuid4()),
    )
    return change["id"]


async def undo_last(client: AsyncClient, root: str, product_id: int) -> None:
    stock = (await client.get(f"{root}/batches", params={"product_id": product_id})).json()
    resp = await client.post(f"{root}/stock-changes/{stock['last_change']['id']}/undo")
    assert resp.status_code == 200, resp.text


async def correct(client: AsyncClient, root: str, product_id: int, quantity: str) -> None:
    """The only batch of this product."""
    stock = (await client.get(f"{root}/batches", params={"product_id": product_id})).json()
    (batch,) = stock["batches"]
    body = {"quantity": quantity, "quantity_was": batch["quantity"]}
    resp = await client.patch(f"{root}/batches/{batch['id']}", json=body)
    assert resp.status_code == 200, resp.text


async def change(client: AsyncClient, root: str, product_id: int, **body: object) -> None:
    resp = await client.patch(f"{root}/products/{product_id}", json=body)
    assert resp.status_code == 200, resp.text


async def patch(client: AsyncClient, url: str, item: dict | int, **body: object) -> None:
    """A product by its id, or a row."""
    if isinstance(item, dict):
        path = (
            f"products/{item['product_id']}" if item["product_id"] else f"things/{item['thing_id']}"
        )
    else:
        path = f"products/{item}"
    resp = await client.patch(f"{url}/{path}", json=body)
    assert resp.status_code == 204, resp.text


async def items(client: AsyncClient, url: str, **params: object) -> list[dict]:
    resp = await client.get(url, params=params)
    assert resp.status_code == 200, resp.text
    page = resp.json()
    if not params:
        assert page["total"] == len(page["items"])
    return page["items"]


async def rows(client: AsyncClient, url: str) -> list[tuple[str, int | None, bool]]:
    return [(row["name"], row["quantity"], row["is_ticked"]) for row in await items(client, url)]


async def test_an_empty_list(client: AsyncClient, root: str, url: str) -> None:
    await product(client, root)

    resp = await client.get(url)

    assert resp.json() == {"items": [], "total": 0, "page": 1, "page_size": 100}


@pytest.mark.parametrize(
    ("minimum", "packs", "to_buy"),
    [
        ("2", ["2"], None),
        ("2", ["1.99"], 1),
        ("2", ["1", "1"], None),
        ("2", ["1", "0.99"], 1),
        ("4", ["1.5"], 3),
        ("4", ["1"], 3),
        ("4", ["0.99"], 4),
        ("0.5", [], 1),
        ("0.5", ["0.5"], None),
        ("0.01", [], 1),
        ("2.5", ["0.5"], 2),
        ("99999.99", [], 100_000),
        (None, [], None),
        (None, ["0.01"], None),
    ],
)
async def test_what_is_below_its_minimum_and_how_much_to_buy(
    client: AsyncClient,
    root: str,
    url: str,
    minimum: str | None,
    packs: list[str],
    to_buy: int | None,
) -> None:
    await product(client, root, "Milk", minimum, *packs)

    assert await rows(client, url) == ([("Milk", to_buy, False)] if to_buy else [])


async def test_a_row_says_why_it_is_there(client: AsyncClient, root: str, url: str) -> None:
    milk = await product(client, root, "Milk", "4", "1", "0.25", "0.5")
    await post(client, url, name="Candles", quantity=10)

    candles, row = await items(client, url)

    assert row == {
        "product_id": milk,
        "thing_id": None,
        "name": "Milk",
        "quantity": 3,
        "needed": 3,
        "is_asked": False,
        "minimum": "4",
        "in_house": "1.75",
        "parts": ["0.5", "0.25"],
        "is_ticked": False,
    }
    assert candles == {
        "product_id": None,
        "thing_id": candles["thing_id"],
        "name": "Candles",
        "quantity": 10,
        "needed": None,
        "is_asked": True,
        "minimum": None,
        "in_house": None,
        "parts": [],
        "is_ticked": False,
    }


async def test_it_follows_whatever_happens_to_the_stock_and_the_product(
    client: AsyncClient, root: str, url: str
) -> None:
    milk = await product(client, root, "Milk", "2", "2")
    assert await rows(client, url) == []

    await use(client, root, milk, "0.5")
    assert await rows(client, url) == [("Milk", 1, False)]
    await undo_last(client, root, milk)
    assert await rows(client, url) == []
    await correct(client, root, milk, "0.5")
    assert await rows(client, url) == [("Milk", 2, False)]
    await change(client, root, milk, minimum_stock="6")
    assert await rows(client, url) == [("Milk", 6, False)]
    await change(client, root, milk, minimum_stock=None)
    assert await rows(client, url) == []
    await change(client, root, milk, minimum_stock="1", is_archived=True)
    assert await rows(client, url) == []
    await change(client, root, milk, is_archived=False)
    assert await rows(client, url) == [("Milk", 1, False)]
    await use(client, root, milk, "0.5")
    assert await rows(client, url) == [("Milk", 1, False)]


async def test_by_name_with_the_basket_at_the_end(client: AsyncClient, root: str, url: str) -> None:
    for name in ("Zucchini", "Éclairs", "bread"):
        await product(client, root, name, "1")
    for name in ("Éclair box", "candles"):
        await post(client, url, name=name)
    listed = {row["name"]: row for row in await items(client, url)}
    await patch(client, url, listed["bread"], is_ticked=True)
    await patch(client, url, listed["candles"], is_ticked=True)

    names = [name for name, *_ in await rows(client, url)]
    assert names == ["Éclair box", "Éclairs", "Zucchini", "bread", "candles"]

    pages = [await items(client, url, page=page, page_size=2) for page in (1, 2, 3, 4)]
    assert [[row["name"] for row in page] for page in pages] == [
        names[:2],
        names[2:4],
        names[4:],
        [],
    ]


async def test_ticking_twice_and_back(client: AsyncClient, root: str, url: str) -> None:
    await product(client, root, "Milk", "2", "1")
    await post(client, url, name="Candles")

    for row in await items(client, url):
        await patch(client, url, row, is_ticked=True)
        await patch(client, url, row, is_ticked=True)
    assert await rows(client, url) == [("Candles", None, True), ("Milk", 1, True)]
    for row in await items(client, url):
        await patch(client, url, row)
        await patch(client, url, row, is_ticked=False)
        await patch(client, url, row, is_ticked=False)
    assert await rows(client, url) == [("Candles", None, False), ("Milk", 1, False)]


async def test_a_tick_never_changes_the_stock(client: AsyncClient, root: str, url: str) -> None:
    milk = await product(client, root, "Milk", "2", "1")
    stock = {"product_id": milk}
    before = (await client.get(f"{root}/batches", params=stock)).json()

    await patch(client, url, milk, is_ticked=True)

    assert (await client.get(f"{root}/batches", params=stock)).json() == before


async def test_a_tick_stays_while_less_is_left(client: AsyncClient, root: str, url: str) -> None:
    """Somebody at home uses some, while it is in the basket already."""
    milk = await product(client, root, "Milk", "4", "3")
    await patch(client, url, milk, is_ticked=True)

    await use(client, root, milk, "1")

    assert await rows(client, url) == [("Milk", 2, True)]


async def test_adding_the_packs_takes_it_off(client: AsyncClient, root: str, url: str) -> None:
    milk = await product(client, root, "Milk", "4", "1.5")
    await patch(client, url, milk, is_ticked=True)

    await add_packs(client, root, milk, "3")
    assert await rows(client, url) == []

    # It was a mistake, so they are still in the basket.
    await undo_last(client, root, milk)
    assert await rows(client, url) == [("Milk", 3, True)]


async def test_what_was_not_bought_stays_without_a_tick(
    client: AsyncClient, root: str, url: str
) -> None:
    milk = await product(client, root, "Milk", "3")
    await patch(client, url, milk, is_ticked=True)

    await add_packs(client, root, milk, "1")

    assert await rows(client, url) == [("Milk", 2, False)]


@pytest.mark.parametrize("way", ["correct", "minimum", "archive"])
async def test_an_old_tick_hides_nothing(
    client: AsyncClient, root: str, url: str, way: str
) -> None:
    """Above its minimum without adding packs, and below it again later."""
    milk = await product(client, root, "Milk", "2", "1")
    await patch(client, url, milk, is_ticked=True)
    assert await rows(client, url) == [("Milk", 1, True)]

    if way == "correct":
        await correct(client, root, milk, "2")
        assert await rows(client, url) == []
        await use(client, root, milk, "1")
    elif way == "minimum":
        await change(client, root, milk, minimum_stock="1")
        assert await rows(client, url) == []
        await change(client, root, milk, minimum_stock="2")
    else:
        await change(client, root, milk, is_archived=True)
        assert await rows(client, url) == []
        await change(client, root, milk, is_archived=False)

    assert await rows(client, url) == [("Milk", 1, False)]


@pytest.mark.parametrize("way", ["use", "minimum"])
async def test_an_old_tick_of_something_by_hand_hides_nothing_either(
    client: AsyncClient, root: str, url: str, way: str
) -> None:
    milk = await product(client, root, "Milk", "2", "2")
    await post(client, url, product_id=milk, quantity=1)
    await patch(client, url, milk, is_ticked=True)
    assert await rows(client, url) == [("Milk", 1, True)]

    if way == "use":
        await use(client, root, milk, "2")
    else:
        await change(client, root, milk, minimum_stock="4")

    assert await rows(client, url) == [("Milk", 2, False)]


async def test_undoing_a_change_drops_only_a_tick_from_after_it(
    client: AsyncClient, root: str, url: str
) -> None:
    milk = await product(client, root, "Milk", "2", "1")
    await correct(client, root, milk, "5")
    # By hand, because it is not below its minimum now.
    await post(client, url, product_id=milk, quantity=1)
    await patch(client, url, milk, is_ticked=True)

    await undo_last(client, root, milk)
    assert await rows(client, url) == [("Milk", 1, False)]

    await patch(client, url, milk, is_ticked=True)
    await correct(client, root, milk, "5")
    await undo_last(client, root, milk)
    assert await rows(client, url) == [("Milk", 1, True)]


@pytest.mark.parametrize("minimum", ["4", None])
async def test_undoing_packs_drops_a_tick_for_the_rest(
    client: AsyncClient, root: str, url: str, minimum: str | None
) -> None:
    """It was below its minimum before and after, and more has to be bought than was ticked."""
    milk = await product(client, root, "Milk", minimum)
    if minimum is None:
        await post(client, url, product_id=milk, quantity=4)
    await add_packs(client, root, milk, "2")
    await patch(client, url, milk, is_ticked=True)
    assert await rows(client, url) == [("Milk", 2, True)]

    await undo_last(client, root, milk)

    assert await rows(client, url) == [("Milk", 4, False)]


async def recount(client: AsyncClient, root: str, batch: int, was: str, quantity: str) -> None:
    body = {"quantity": quantity, "quantity_was": was}
    resp = await client.patch(f"{root}/batches/{batch}", json=body)
    assert resp.status_code == 200, resp.text


async def let_pass(session: AsyncSession, time: timedelta) -> None:
    """As if every change until now was this much longer ago."""
    await session.execute(update(StockChange).values(created_at=StockChange.created_at - time))
    await session.commit()


async def test_correcting_or_removing_what_was_just_added(
    client: AsyncClient, root: str, url: str
) -> None:
    """Six were asked for and filled in, and only four were bought."""
    cola = await product(client, root, "Cola")
    old = await add_packs(client, root, cola, "3")
    await post(client, url, product_id=cola, quantity=6)
    await patch(client, url, cola, is_ticked=True)
    # What was there already says nothing about what was bought.
    await recount(client, root, old, "3", "2")
    assert await rows(client, url) == [("Cola", 6, True)]
    new = await add_packs(client, root, cola, "6")
    assert await rows(client, url) == []

    await recount(client, root, old, "2", "1")
    assert await rows(client, url) == []
    await recount(client, root, new, "6", "4")
    assert await rows(client, url) == [("Cola", 2, False)]
    await undo_last(client, root, cola)
    assert await rows(client, url) == []
    assert (await client.delete(f"{root}/batches/{new}")).status_code == 204
    assert await rows(client, url) == [("Cola", 6, False)]


@pytest.mark.parametrize("is_removed", [False, True])
@pytest.mark.parametrize(("minutes", "is_back"), [(59, True), (61, False), (30_000, False)])
async def test_a_later_recount_is_not_about_what_was_bought(
    client: AsyncClient,
    db_session: AsyncSession,
    root: str,
    url: str,
    minutes: int,
    is_back: bool,
    is_removed: bool,
) -> None:
    """Somebody used a pack and never wrote it down, or threw the last ones away."""
    cola = await product(client, root, "Cola")
    await post(client, url, product_id=cola, quantity=3)
    await patch(client, url, cola, is_ticked=True)
    batch = await add_packs(client, root, cola, "3")
    await use(client, root, cola, "1")
    assert await rows(client, url) == []
    await let_pass(db_session, timedelta(minutes=minutes))

    if is_removed:
        assert (await client.delete(f"{root}/batches/{batch}")).status_code == 204
    else:
        await recount(client, root, batch, "2", "1")

    left = 2 if is_removed else 1
    assert await rows(client, url) == ([("Cola", left, False)] if is_back else [])


async def test_a_later_recount_leaves_the_rest_as_it_is(
    client: AsyncClient, db_session: AsyncSession, root: str, url: str
) -> None:
    """Only a part was bought, and the rest is in the basket."""
    cola = await product(client, root, "Cola")
    await post(client, url, product_id=cola, quantity=6)
    batch = await add_packs(client, root, cola, "4")
    await patch(client, url, cola, is_ticked=True)
    assert await rows(client, url) == [("Cola", 2, True)]

    # Right after it there is more to buy than was ticked.
    await recount(client, root, batch, "4", "3")
    assert await rows(client, url) == [("Cola", 3, False)]
    await undo_last(client, root, cola)
    assert await rows(client, url) == [("Cola", 2, True)]

    # And then there is less, or the same again.
    await recount(client, root, batch, "4", "5")
    assert await rows(client, url) == [("Cola", 1, True)]
    await recount(client, root, batch, "5", "3")
    assert await rows(client, url) == [("Cola", 3, False)]
    await recount(client, root, batch, "3", "4")
    assert await rows(client, url) == [("Cola", 2, True)]

    await let_pass(db_session, timedelta(days=1))
    await recount(client, root, batch, "4", "6")
    assert await rows(client, url) == [("Cola", 2, True)]
    await recount(client, root, batch, "6", "3")
    assert await rows(client, url) == [("Cola", 2, True)]


@pytest.mark.parametrize("minimum", ["9", None])
async def test_a_tick_that_ended_never_comes_back(
    client: AsyncClient, root: str, url: str, minimum: str | None
) -> None:
    """A correction ended it, and then somebody changes the amount or takes that back."""
    cola = await product(client, root, "Cola", minimum)
    await post(client, url, product_id=cola, quantity=12)
    batch = await add_packs(client, root, cola, "4")
    await patch(client, url, cola, is_ticked=True)
    await recount(client, root, batch, "4", "3")
    assert await rows(client, url) == [("Cola", 9, False)]

    if minimum is None:
        await patch(client, url, cola, quantity=10)
        assert await rows(client, url) == [("Cola", 10, False)]
    else:
        assert (await client.delete(f"{url}/products/{cola}")).status_code == 204
        assert await rows(client, url) == [("Cola", 6, False)]


async def test_undoing_packs_brings_it_back_whenever_that_is(
    client: AsyncClient, db_session: AsyncSession, root: str, url: str
) -> None:
    cola = await product(client, root, "Cola")
    await post(client, url, product_id=cola, quantity=3)
    await patch(client, url, cola, is_ticked=True)
    await add_packs(client, root, cola, "3")
    await let_pass(db_session, timedelta(days=30))
    assert await rows(client, url) == []

    await undo_last(client, root, cola)

    assert await rows(client, url) == [("Cola", 3, True)]


async def test_a_later_recount_below_the_minimum_follows_the_stock(
    client: AsyncClient, db_session: AsyncSession, root: str, url: str
) -> None:
    milk = await product(client, root, "Milk", "2")
    await patch(client, url, milk, is_ticked=True)
    batch = await add_packs(client, root, milk, "2")
    await let_pass(db_session, timedelta(days=30))
    assert await rows(client, url) == []

    await recount(client, root, batch, "2", "1")

    assert await rows(client, url) == [("Milk", 1, False)]


async def test_by_hand_while_there_is_enough(client: AsyncClient, root: str, url: str) -> None:
    milk = await product(client, root, "Milk", None, "8")

    row = await post(client, url, product_id=milk)
    assert (row["name"], row["quantity"], row["is_asked"], row["in_house"]) == (
        "Milk",
        None,
        True,
        "8",
    )
    await patch(client, url, milk, is_ticked=True)
    await use(client, root, milk, "1")
    assert await rows(client, url) == [("Milk", None, True)]

    # Without an amount the first packs are enough.
    await add_packs(client, root, milk, "0.5")
    assert await rows(client, url) == []
    await undo_last(client, root, milk)
    assert await rows(client, url) == [("Milk", None, True)]


async def test_by_hand_the_rest_stays_too(client: AsyncClient, root: str, url: str) -> None:
    cola = await product(client, root, "Cola")
    await post(client, url, product_id=cola, quantity=6)
    await patch(client, url, cola, is_ticked=True)

    await add_packs(client, root, cola, "1.5")
    # Whole packs, and what happens to them after that does not matter.
    assert await rows(client, url) == [("Cola", 5, False)]
    await use(client, root, cola, "1.5")
    assert await rows(client, url) == [("Cola", 5, False)]
    await add_packs(client, root, cola, "4.5")
    assert await rows(client, url) == []

    # It is something new after that, and so is what was added before.
    await post(client, url, product_id=cola, quantity=2)
    assert await rows(client, url) == [("Cola", 2, False)]


async def test_by_hand_and_below_its_minimum_is_one_row(
    client: AsyncClient, root: str, url: str
) -> None:
    milk = await product(client, root, "Milk", "4", "1")

    # What is there already stays as it is.
    row = await post(client, url, product_id=milk)
    assert (row["quantity"], row["needed"], row["is_asked"]) == (3, 3, False)
    # The larger of the two, and not both together.
    await post(client, url, product_id=milk, quantity=2)
    assert await rows(client, url) == [("Milk", 3, False)]
    await patch(client, url, milk, quantity=6)
    assert await rows(client, url) == [("Milk", 6, False)]
    row = await post(client, url, name="milk")
    assert (row["quantity"], row["needed"], row["is_asked"]) == (6, 3, True)

    assert (await client.delete(f"{url}/products/{milk}")).status_code == 204
    assert await rows(client, url) == [("Milk", 3, False)]
    # Twice is the same as once, also when nobody ever did anything with it.
    tea = await product(client, root, "Tea")
    for one in (milk, tea):
        assert (await client.delete(f"{url}/products/{one}")).status_code == 204


async def test_the_same_thing_without_its_accent_is_one_row(
    client: AsyncClient, root: str, url: str
) -> None:
    await post(client, url, name="Purè")

    await post(client, url, name="PURE", quantity=2)

    assert await rows(client, url) == [("Purè", 2, False)]


@pytest.mark.parametrize("body", [{"minimum_stock": "2"}, {"is_archived": True}])
async def test_a_taken_name_is_still_refused_when_the_list_changes_too(
    client: AsyncClient, root: str, url: str, body: dict
) -> None:
    await product(client, root, "Tea")
    milk = await product(client, root, "Milk", None, "1")

    resp = await client.patch(f"{root}/products/{milk}", json={"name": "Tea", **body})

    assert resp.status_code == 409, resp.text


async def test_a_tick_from_before_it_was_taken_off_hides_nothing_later(
    client: AsyncClient, root: str, url: str
) -> None:
    milk = await product(client, root, "Milk", "2", "2")
    await post(client, url, product_id=milk)
    await patch(client, url, milk, is_ticked=True)
    assert (await client.delete(f"{url}/products/{milk}")).status_code == 204
    assert await rows(client, url) == []

    await use(client, root, milk, "1")

    assert await rows(client, url) == [("Milk", 1, False)]


async def test_taking_off_what_somebody_added(client: AsyncClient, root: str, url: str) -> None:
    milk = await product(client, root)
    await post(client, url, product_id=milk, quantity=2)
    candles = await post(client, url, name="Candles")

    assert (await client.delete(f"{url}/products/{milk}")).status_code == 204
    assert (await client.delete(f"{url}/things/{candles['thing_id']}")).status_code == 204

    assert await rows(client, url) == []
    assert (await client.delete(f"{url}/things/{candles['thing_id']}")).status_code == 404


async def test_the_same_again_takes_the_tick_away(client: AsyncClient, root: str, url: str) -> None:
    milk = await product(client, root, "Milk", "2")
    await post(client, url, name="Candles", quantity=4)
    for row in await items(client, url):
        await patch(client, url, row, is_ticked=True)

    await post(client, url, name=" CANDLES ")
    await post(client, url, product_id=milk)

    assert await rows(client, url) == [("Candles", 4, False), ("Milk", 2, False)]
    await post(client, url, name="candles", quantity=5)
    assert await rows(client, url) == [("Candles", 5, False), ("Milk", 2, False)]


@pytest.mark.parametrize("typed", ["caffè", "CAFFE", "  Caffe\u0300 "])
async def test_a_name_finds_its_product(
    client: AsyncClient, root: str, url: str, typed: str
) -> None:
    coffee = await product(client, root, "Caffè")
    await product(client, root, "Caffè macinato")

    row = await post(client, url, name=typed)

    assert (row["product_id"], row["name"]) == (coffee, "Caffè")


async def test_the_exact_name_goes_before_one_with_another_accent(
    client: AsyncClient, root: str, url: str
) -> None:
    await product(client, root, "Caffè")
    plain = await product(client, root, "Caffe")

    assert (await post(client, url, name="caffe"))["product_id"] == plain


async def test_an_archived_product(client: AsyncClient, root: str, url: str) -> None:
    milk = await product(client, root, "Milk", "4")
    await post(client, url, product_id=milk, quantity=9)
    await change(client, root, milk, is_archived=True)

    # Nobody wants it any more, and that stays so when it is back.
    assert await rows(client, url) == []
    assert (await client.post(url, json={"product_id": milk})).status_code == 409
    resp = await client.patch(f"{url}/products/{milk}", json={"is_ticked": True})
    assert resp.status_code == 404
    await change(client, root, milk, is_archived=False)
    assert await rows(client, url) == [("Milk", 4, False)]

    # Its name is free here, because nothing of it is suggested.
    await change(client, root, milk, is_archived=True)
    assert (await post(client, url, name="Milk"))["product_id"] is None


async def test_another_quantity(client: AsyncClient, root: str, url: str) -> None:
    milk = await product(client, root)
    await post(client, url, product_id=milk)
    await post(client, url, name="Candles", quantity=4)

    for row in await items(client, url):
        await patch(client, url, row, quantity=7)
    assert await rows(client, url) == [("Candles", 7, False), ("Milk", 7, False)]
    for row in await items(client, url):
        await patch(client, url, row, quantity=None)
    assert await rows(client, url) == [("Candles", None, False), ("Milk", None, False)]


async def test_clearing_takes_only_what_is_ticked_and_no_product(
    client: AsyncClient, root: str, url: str
) -> None:
    await product(client, root, "Milk", "1")
    for name in ("Bags", "Candles", "Foil", "Tape"):
        await post(client, url, name=name)
    listed = {row["name"]: row for row in await items(client, url)}
    for name in ("Bags", "Candles", "Tape", "Milk"):
        await patch(client, url, listed[name], is_ticked=True)
    # The foil has no tick any more, and nobody saw the tape.
    ids = [listed[name]["thing_id"] for name in ("Bags", "Candles", "Foil")]

    for _ in range(2):
        resp = await client.post(f"{url}/clear", json={"thing_ids": [*ids, 999_999]})
        assert resp.status_code == 204

    assert await rows(client, url) == [
        ("Foil", None, False),
        ("Milk", 1, True),
        ("Tape", None, True),
    ]


async def test_clearing_never_takes_a_product(
    client: AsyncClient, root: str, url: str, db_session: AsyncSession
) -> None:
    milk = await product(client, root, "Milk", "1")
    await patch(client, url, milk, is_ticked=True)
    item_id = await db_session.scalar(select(ShoppingItem.id))

    assert (await client.post(f"{url}/clear", json={"thing_ids": [item_id]})).status_code == 204
    assert (await client.delete(f"{url}/things/{item_id}")).status_code == 404

    assert await rows(client, url) == [("Milk", 1, True)]


async def test_there_is_a_limit_to_what_is_no_product(
    client: AsyncClient, root: str, url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(shopping_list, "MAX_THINGS", 2)
    milk = await product(client, root)
    await post(client, url, product_id=milk)
    await post(client, url, name="Candles")
    await post(client, url, name="Foil")

    assert (await client.post(url, json={"name": "Tape"})).status_code == 409
    # What is there already is not one more.
    await post(client, url, name="Foil", quantity=2)
    await post(client, url, name="Milk")
    assert len(await items(client, url)) == 3


async def test_a_tick_on_what_is_not_on_the_list(client: AsyncClient, root: str, url: str) -> None:
    """Somebody else added its packs a moment ago."""
    milk = await product(client, root, "Milk", "1", "1")

    resp = await client.patch(f"{url}/products/{milk}", json={"is_ticked": True})

    assert (resp.status_code, resp.json()) == (404, {"detail": "This is not on the list"})


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"name": None},
        {"name": "   "},
        {"name": "x" * 256},
        {"name": "a\x00b"},
        {"name": "Milk", "product_id": 1},
        {"product_id": 0},
        {"product_id": "1"},
        {"name": "Milk", "quantity": 0},
        {"name": "Milk", "quantity": 1000},
        {"name": "Milk", "quantity": 1.5},
        {"name": "Milk", "quantity": "2"},
    ],
)
async def test_it_refuses_what_makes_no_sense(client: AsyncClient, url: str, body: dict) -> None:
    assert (await client.post(url, json=body)).status_code == 422


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("GET", "?page=0", None),
        ("GET", "?page_size=101", None),
        ("PATCH", "/products/1", {"quantity": 0}),
        ("PATCH", "/things/99999999999", {}),
        ("POST", "/clear", {"thing_ids": []}),
        ("POST", "/clear", {"thing_ids": [1] * 201}),
    ],
)
async def test_it_refuses_the_rest_too(
    client: AsyncClient, url: str, method: str, path: str, body: dict | None
) -> None:
    assert (await client.request(method, f"{url}{path}", json=body)).status_code == 422


ROUTES = [
    ("GET", "", None),
    ("POST", "", {"product_id": "product"}),
    ("POST", "", {"name": "Milk"}),
    ("PATCH", "/products/{product}", {"is_ticked": True}),
    ("DELETE", "/products/{product}", None),
    ("PATCH", "/things/{thing}", {"is_ticked": True}),
    ("DELETE", "/things/{thing}", None),
    ("POST", "/clear", {"thing_ids": ["thing"]}),
]


async def _call(
    client: AsyncClient, url: str, route: tuple, product_id: int, thing_id: int
) -> tuple[int, object]:
    method, path, body = route
    ids = {"product": product_id, "thing": thing_id}
    if body:
        body = {
            key: [ids[one] for one in value] if isinstance(value, list) else ids.get(value, value)  # type: ignore[arg-type]
            for key, value in body.items()
        }
    resp = await client.request(method, f"{url}{path.format(**ids)}", json=body)
    return resp.status_code, resp.json() if resp.content else None


@pytest.fixture
async def filled(client: AsyncClient, root: str, url: str) -> tuple[int, int]:
    """Milk below its minimum and asked for, and candles, both ticked."""
    milk = await product(client, root, "Milk", "2", "1")
    await post(client, url, product_id=milk, quantity=3)
    candles = await post(client, url, name="Candles")
    await patch(client, url, milk, is_ticked=True)
    await patch(client, url, candles, is_ticked=True)
    return milk, candles["thing_id"]


async def test_another_household_gives_nothing_away(
    client: AsyncClient,
    url: str,
    filled: tuple[int, int],
    member: User,
    make_user: MakeUser,
    make_household: MakeHousehold,
    sign_in: SignIn,
) -> None:
    before = await items(client, url)
    stranger = await make_user("stranger@example.com", is_admin=True)
    own = f"/api/v1/households/{(await make_household(stranger)).id}/shopping-list"
    await sign_in(stranger)

    for route in ROUTES:
        answer = await _call(client, url, route, *filled)
        assert answer == (404, {"detail": "Household not found"}), route
    # Their own household, with the ids of the other one.
    for route in ROUTES:
        if "{" in route[1] or "product_id" in (route[2] or {}):
            assert (await _call(client, own, route, *filled))[0] == 404, route
    assert (await _call(client, own, ROUTES[-1], *filled))[0] == 204
    assert await items(client, own) == []
    # The name of a product somewhere else is only a name.
    assert (await post(client, own, name="Milk"))["product_id"] is None

    await sign_in(member)
    assert await items(client, url) == before


async def test_it_needs_a_session(client: AsyncClient, url: str, filled: tuple[int, int]) -> None:
    client.cookies.clear()
    for route in ROUTES:
        assert (await _call(client, url, route, *filled))[0] == 401, route


async def test_it_goes_away_with_the_household(
    client: AsyncClient,
    root: str,
    filled: tuple[int, int],
    home: Household,
    db_session: AsyncSession,
    make_user: MakeUser,
    sign_in: SignIn,
) -> None:
    owner = await db_session.scalar(select(User).where(User.email == "owner@example.com"))
    assert owner is not None
    await sign_in(owner)

    assert (await client.post(f"{root}/delete", json={"name": "Home"})).status_code == 204

    assert await db_session.scalar(select(func.count()).select_from(ShoppingItem)) == 0


async def test_nothing_of_it_is_logged(
    client: AsyncClient, url: str, caplog: pytest.LogCaptureFixture, filled: tuple[int, int]
) -> None:
    for route in ROUTES:
        await _call(client, url, route, *filled)

    assert "audit event" not in caplog.text
    assert "Candles" not in caplog.text


async def test_the_number_of_queries_does_not_grow(
    client: AsyncClient, root: str, url: str, test_engine: AsyncEngine
) -> None:
    seen: list[str] = []

    def count(_conn: object, _cursor: object, statement: str, *_: object) -> None:
        if statement.startswith(("SELECT", "WITH")):
            seen.append(statement)

    event.listen(test_engine.sync_engine, "before_cursor_execute", count)
    try:
        amounts = []
        for number in range(1, 6):
            one = await product(client, root, f"Product {number}", "9", "1", "0.5")
            await patch(client, url, one, is_ticked=True)
            await post(client, url, name=f"Thing {number}")
            if number in (1, 5):
                seen.clear()
                assert len(await items(client, url)) == number * 2
                amounts.append(len(seen))
    finally:
        event.remove(test_engine.sync_engine, "before_cursor_execute", count)

    assert amounts[0] == amounts[1] > 0


async def test_an_amount_is_compared_exactly(client: AsyncClient, root: str, url: str) -> None:
    """Added up as floats in Postgres, ten times 0.1 is less than 1."""
    await product(client, root, "Milk", "1", *["0.1"] * 10)
    assert await rows(client, url) == []

    tea = await product(client, root, "Tea", "3", *["0.1"] * 10)
    assert await rows(client, url) == [("Tea", 2, False)]
    (row,) = await items(client, url)
    assert (row["product_id"], Decimal(row["in_house"])) == (tea, 1)
