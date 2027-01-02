from decimal import Decimal

import pytest
from httpx import AsyncClient, Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Household, Product, Unit, User
from tests.conftest import MakeHousehold, MakeUser, SignIn

FULL = {
    "name": "Coffee",
    "pack_size": {"amount": "250", "label": "g"},
    "minimum_stock": "0.5",
    "shelf_life_days": 365,
    "opened_shelf_life_days": 30,
}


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
    return f"/api/v1/households/{home.id}/products"


async def add(client: AsyncClient, path: str, name: str = "Coffee", **fields: object) -> dict:
    resp = await client.post(path, json={"name": name} | fields)
    assert resp.status_code == 201, resp.text
    return resp.json()


async def names(client: AsyncClient, path: str, **params: object) -> list[str]:
    resp = await client.get(path, params=params)
    assert resp.status_code == 200, resp.text
    return [item["name"] for item in resp.json()["items"]]


async def test_a_product_needs_only_a_name(client: AsyncClient, path: str) -> None:
    created = await add(client, path, "  Farm   eggs ")

    assert created == {
        "id": created["id"],
        "name": "Farm eggs",
        "pack_size": None,
        "minimum_stock": None,
        "shelf_life_days": None,
        "opened_shelf_life_days": None,
        "is_archived": False,
    }
    assert (await client.get(f"{path}/{created['id']}")).json() == created


async def test_half_a_pack_is_stored_exactly(
    client: AsyncClient, path: str, db_session: AsyncSession
) -> None:
    created = await add(client, path, **FULL)

    assert {key: created[key] for key in FULL} == FULL
    product = (await db_session.scalars(select(Product))).one()
    await db_session.refresh(product)
    assert product.minimum_stock == Decimal("0.5")
    assert isinstance(product.minimum_stock, Decimal)
    assert product.minimum_stock_unit == "pack"


async def test_pack_is_the_only_unit(db_session: AsyncSession) -> None:
    assert (await db_session.scalars(select(Unit.code))).all() == ["pack"]


@pytest.mark.parametrize(
    ("sent", "answered"),
    [("0.01", "0.01"), ("99999.99", "99999.99"), ("500", "500"), ("2.50", "2.5"), ("007", "7")],
)
async def test_an_amount_comes_back_in_its_shortest_form(
    client: AsyncClient, path: str, sent: str, answered: str
) -> None:
    created = await add(client, path, minimum_stock=sent, pack_size={"amount": sent, "label": "ml"})

    assert created["minimum_stock"] == answered
    assert created["pack_size"]["amount"] == answered


@pytest.mark.parametrize(
    "amount",
    [
        "0",
        "0.00",
        "-1",
        "0.125",
        # A thousand in Italian and Dutch.
        "1.000",
        "100000",
        "1e3",
        "NaN",
        "Infinity",
        "0,5",
        "",
        " 1",
        "1\n",
        "\u0661",
        # A number would have been a float on its way here.
        0.5,
        1,
        True,
    ],
)
async def test_an_amount_that_is_not_exact_or_too_large_is_refused(
    client: AsyncClient, path: str, amount: object
) -> None:
    product = await add(client, path)
    for field, value in (
        ("minimum_stock", amount),
        ("pack_size", {"amount": amount, "label": "g"}),
    ):
        created = await client.post(path, json={"name": "New", field: value})
        changed = await client.patch(f"{path}/{product['id']}", json={field: value})
        for resp in (created, changed):
            assert resp.status_code == 422
            assert resp.json()["detail"][0]["msg"] == "Value error, not a valid amount"
            assert resp.json()["detail"][0]["loc"][1] == field


@pytest.mark.parametrize(
    "change",
    [
        {"name": "  "},
        {"name": "x" * 256},
        {"name": "a\x00"},
        {"pack_size": {"amount": "500"}},
        {"pack_size": {"label": "g"}},
        {"pack_size": {"amount": "500", "label": "oz"}},
        {"pack_size": {"amount": None, "label": "g"}},
        {"shelf_life_days": 0},
        {"shelf_life_days": -1},
        {"shelf_life_days": 10_000},
        {"shelf_life_days": 1.5},
        {"shelf_life_days": "7"},
        {"opened_shelf_life_days": 0},
        {"opened_shelf_life_days": 10_000},
    ],
)
async def test_invalid_values_are_refused(
    client: AsyncClient, path: str, change: dict[str, object]
) -> None:
    product = await add(client, path)

    created = await client.post(path, json={"name": "New"} | change)
    changed = await client.patch(f"{path}/{product['id']}", json=change)

    assert (created.status_code, changed.status_code) == (422, 422)


async def test_a_name_is_required(client: AsyncClient, path: str) -> None:
    assert (await client.post(path, json={})).status_code == 422


async def test_a_name_that_grows_when_it_is_composed_is_measured_after_that(
    client: AsyncClient, path: str
) -> None:
    assert (await client.post(path, json={"name": "\u0958" * 200})).status_code == 422


async def test_an_update_changes_only_what_was_sent(client: AsyncClient, path: str) -> None:
    product = await add(client, path, **FULL)
    url = f"{path}/{product['id']}"

    changed = (await client.patch(url, json={"minimum_stock": "2.5", "name": None})).json()
    assert changed == product | {"minimum_stock": "2.5"}

    cleared = {"pack_size": None, "minimum_stock": None, "shelf_life_days": None}
    cleared["opened_shelf_life_days"] = None
    assert (await client.patch(url, json=cleared)).json() == product | cleared
    assert (await client.get(url)).json() == product | cleared


@pytest.mark.parametrize(
    "half",
    [{"pack_size_amount": Decimal(1)}, {"pack_size_label": "g"}, {"minimum_stock": Decimal(1)}],
)
async def test_the_database_refuses_half_an_amount(
    db_session: AsyncSession, home: Household, half: dict[str, object]
) -> None:
    db_session.add(Product(household_id=home.id, name="Half", **half))

    with pytest.raises(IntegrityError):
        await db_session.flush()


@pytest.mark.parametrize(
    ("taken", "name"),
    [("Milk", "mILK"), ("CAFFÈ", "caffè"), ("Caffè", "Caffe\u0300"), ("Rye bread", "rye  bread")],
)
async def test_a_name_is_there_once(client: AsyncClient, path: str, taken: str, name: str) -> None:
    await add(client, path, taken)
    other = await add(client, path, "Other")

    created = await client.post(path, json={"name": name})
    renamed = await client.patch(f"{path}/{other['id']}", json={"name": name})

    for resp in (created, renamed):
        assert resp.status_code == 409
        assert resp.json()["archived_product_id"] is None
    assert await names(client, path) == sorted([taken, "Other"], key=str.lower)


async def test_a_product_can_change_the_case_of_its_own_name(
    client: AsyncClient, path: str
) -> None:
    product = await add(client, path, "milk")

    resp = await client.patch(f"{path}/{product['id']}", json={"name": "Milk"})

    assert resp.json()["name"] == "Milk"


async def test_a_name_that_only_differs_in_an_accent_is_free(
    client: AsyncClient, path: str
) -> None:
    await add(client, path, "Pate")
    await add(client, path, "Paté")


async def test_the_name_of_an_archived_product_leads_to_it(client: AsyncClient, path: str) -> None:
    product = await add(client, path, "Milk")
    other = await add(client, path, "Other")
    await client.patch(f"{path}/{product['id']}", json={"is_archived": True})

    created = await client.post(path, json={"name": "MILK"})
    renamed = await client.patch(f"{path}/{other['id']}", json={"name": "MILK"})

    for resp in (created, renamed):
        assert resp.status_code == 409
        assert resp.json()["archived_product_id"] == product["id"]


async def test_archiving_hides_a_product_until_it_is_brought_back(
    client: AsyncClient, path: str
) -> None:
    product = await add(client, path, **FULL)
    await add(client, path, "Milk")
    url = f"{path}/{product['id']}"

    archived = await client.patch(url, json={"is_archived": True})

    assert archived.json() == product | {"is_archived": True}
    assert await names(client, path) == ["Milk"]
    assert await names(client, path, archived=True) == ["Coffee"]
    assert (await client.get(url)).json()["is_archived"] is True
    # It is in no list, but a search says that it is there.
    page = (await client.get(path, params={"search": "coff"})).json()
    assert (page["items"], page["total"], page["archived_total"]) == ([], 0, 1)

    assert (await client.patch(url, json={"is_archived": False})).json() == product
    assert await names(client, path) == ["Coffee", "Milk"]


@pytest.mark.parametrize(
    ("search", "found"),
    [
        ("", ["100% juice", "Caffè macinato", "Decaffeinated", "İçecek", "Zucchero"]),
        ("caffe", ["Caffè macinato", "Decaffeinated"]),
        ("CAFFÈ", ["Caffè macinato", "Decaffeinated"]),
        (" caffe\u0300 ", ["Caffè macinato", "Decaffeinated"]),
        ("icecek", ["İçecek"]),
        ("100%   juice", ["100% juice"]),
        # Not a wildcard.
        ("%", ["100% juice"]),
        ("_", []),
        ("tea", []),
    ],
)
async def test_search_finds_a_part_of_a_name(
    client: AsyncClient, path: str, search: str, found: list[str]
) -> None:
    for name in ("Zucchero", "Caffè macinato", "Decaffeinated", "100% juice", "İçecek"):
        await add(client, path, name)

    assert await names(client, path, search=search) == found


async def test_the_list_comes_in_pages(client: AsyncClient, path: str) -> None:
    for name in ("c", "A", "b"):
        await add(client, path, name)

    assert await names(client, path, page_size=2) == ["A", "b"]
    page = (await client.get(path, params={"page_size": 2, "page": 2})).json()
    assert [item["name"] for item in page["items"]] == ["c"]
    assert (page["total"], page["page"], page["page_size"]) == (3, 2, 2)


@pytest.mark.parametrize("params", [{"page": 0}, {"page_size": 101}, {"search": "a\x00"}])
async def test_the_list_refuses_what_makes_no_sense(
    client: AsyncClient, path: str, params: dict[str, object]
) -> None:
    assert (await client.get(path, params=params)).status_code == 422


async def every_request(client: AsyncClient, path: str, product_id: int) -> list[Response]:
    return [
        await client.get(path),
        await client.post(path, json={"name": "Theirs"}),
        await client.get(f"{path}/{product_id}"),
        await client.patch(f"{path}/{product_id}", json={"name": "Theirs"}),
    ]


async def test_another_household_does_not_exist(
    client: AsyncClient,
    path: str,
    make_user: MakeUser,
    make_household: MakeHousehold,
    sign_in: SignIn,
) -> None:
    product = await add(client, path)
    stranger = await make_user("stranger@example.com", is_admin=True)
    elsewhere = await make_household(stranger)
    await sign_in(stranger)

    for resp in await every_request(client, path, product["id"]):
        assert resp.status_code == 404
        assert resp.json() == {"detail": "Household not found"}
    # Nor through a household of their own.
    own = f"/api/v1/households/{elsewhere.id}/products"
    assert await names(client, own) == []
    for resp in (
        await client.get(f"{own}/{product['id']}"),
        await client.patch(f"{own}/{product['id']}", json={"name": "Theirs"}),
    ):
        assert resp.status_code == 404
    # Nor does a name there matter here.
    await add(client, own)


async def test_a_product_is_only_found_through_its_own_household(
    client: AsyncClient, path: str, member: User, make_household: MakeHousehold
) -> None:
    """For somebody who is in both."""
    product = await add(client, path)
    other = await make_household(member, name="Cabin")
    wrong = f"/api/v1/households/{other.id}/products/{product['id']}"

    assert (await client.get(wrong)).status_code == 404
    assert (await client.patch(wrong, json={"is_archived": True})).status_code == 404
    assert (await client.get(f"{path}/{product['id']}")).json() == product


async def test_products_need_a_session(client: AsyncClient, path: str) -> None:
    product = await add(client, path)
    client.cookies.clear()

    for resp in await every_request(client, path, product["id"]):
        assert resp.status_code == 401


async def test_an_unknown_product(client: AsyncClient, path: str) -> None:
    for product_id, code in ((999_999, 404), (0, 422), (2**31, 422)):
        assert (await client.get(f"{path}/{product_id}")).status_code == code
        assert (await client.patch(f"{path}/{product_id}", json={})).status_code == code


async def test_deleting_a_household_deletes_its_products(
    client: AsyncClient,
    path: str,
    home: Household,
    make_household: MakeHousehold,
    member: User,
    db_session: AsyncSession,
) -> None:
    await add(client, path)
    own = await make_household(member, name="Mine")
    await add(client, f"/api/v1/households/{own.id}/products")

    resp = await client.post(f"/api/v1/households/{own.id}/delete", json={"name": "Mine"})

    assert resp.status_code == 204
    left = await db_session.scalars(select(Product.household_id))
    assert left.all() == [home.id]
