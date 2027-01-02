"""Names that are there once in a household, whatever their case: of products and of locations."""

from sqlalchemy import ColumnElement, Index, func, literal, literal_column, text

# Named, because in some databases lower() leaves a letter with an accent as it is.
COLLATION = "pg_c_utf8"


def unique_name(table: str) -> Index:
    """For a table with a `household_id` and a `name`. It also finds the rows of a household."""
    return Index(
        f"uq_{table}_name",
        "household_id",
        text(f'lower(name COLLATE "{COLLATION}")'),
        unique=True,
    )


def lower_case(value: ColumnElement[str]) -> ColumnElement[str]:
    """The same as in the index."""
    return func.lower(value.collate(COLLATION))


def without_accents(value: ColumnElement[str]) -> ColumnElement[str]:
    """In lower case too. Takes each accent off its letter and drops it. The extension that does
    this is not always there, because only a superuser can add it."""
    apart = func.normalize(lower_case(value), literal_column("NFD"))
    return func.regexp_replace(apart, "[\u0300-\u036f]", "", "g")


def name_contains(name: ColumnElement[str], search: str) -> ColumnElement[bool]:
    """Ignores case and accents. Everything contains an empty search."""
    # Names have single spaces.
    term = " ".join(search.split())
    return func.strpos(without_accents(name), without_accents(literal(term))) > 0
