from datetime import datetime
from decimal import Decimal
from enum import StrEnum

from sqlalchemy import (
    DDL,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    String,
    event,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

PACK = "pack"


class Unit(Base):
    """What an amount of stock is counted in. There is only "pack" until the roadmap adds more."""

    __tablename__ = "units"

    code: Mapped[str] = mapped_column(String(32), primary_key=True)


# For the tests, which create the tables from the models. Everywhere else the migration adds it.
event.listen(Unit.__table__, "after_create", DDL(f"INSERT INTO units (code) VALUES ('{PACK}')"))


class PackLabel(StrEnum):
    """What the size of a pack is measured in. Not a unit of stock."""

    g = "g"
    kg = "kg"
    ml = "ml"
    l = "l"  # noqa: E741
    pieces = "pieces"


class Product(Base):
    """The thing you buy, and not what is in the house."""

    __tablename__ = "products"
    __table_args__ = (
        # Archived products included. The collation is named, because in some databases lower()
        # leaves a letter with an accent as it is. This also finds the products of a household.
        Index(
            "uq_products_name",
            "household_id",
            text('lower(name COLLATE "pg_c_utf8")'),
            unique=True,
        ),
        CheckConstraint(
            "(pack_size_amount IS NULL) = (pack_size_label IS NULL)", name="pack_size_complete"
        ),
        CheckConstraint(
            "(minimum_stock IS NULL) = (minimum_stock_unit IS NULL)", name="minimum_stock_complete"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    household_id: Mapped[int] = mapped_column(ForeignKey("households.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(255))
    pack_size_amount: Mapped[Decimal | None] = mapped_column(Numeric(7, 2))
    # A plain string, with the allowed values checked by the schemas.
    pack_size_label: Mapped[str | None] = mapped_column(String(32))
    minimum_stock: Mapped[Decimal | None] = mapped_column(Numeric(7, 2))
    minimum_stock_unit: Mapped[str | None] = mapped_column(ForeignKey("units.code"))
    shelf_life_days: Mapped[int | None]
    is_archived: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
