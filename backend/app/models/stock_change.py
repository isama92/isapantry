import uuid
from datetime import date, datetime
from decimal import Decimal
from enum import StrEnum

from sqlalchemy import (
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Numeric,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class ChangeKind(StrEnum):
    """What somebody did with the stock of a product."""

    added = "added"
    used = "used"
    thrown_away = "thrown_away"
    # Another quantity on the page of the packs, because the count was wrong.
    corrected = "corrected"
    # Another date or location, or no longer opened.
    edited = "edited"
    opened = "opened"
    # Added by mistake.
    removed = "removed"


class StockChange(Base):
    """One thing that somebody did with the stock of a product. What it did to each batch is in
    `BatchState`, and the amount follows from that."""

    __tablename__ = "stock_changes"
    __table_args__ = (
        ForeignKeyConstraint(
            ["household_id", "product_id"],
            ["products.household_id", "products.id"],
            name="fk_stock_changes_product",
            ondelete="CASCADE",
        ),
        # Whoever adds one holds the product, so the second of two equal requests finds the first.
        UniqueConstraint("product_id", "request_id"),
        # The history of a product, and also everything of a household.
        Index("ix_stock_changes_product", "household_id", "product_id", "id"),
    )

    # Within a product, a higher id is always a later change. See `lock_stock` in app/core/stock.py.
    id: Mapped[int] = mapped_column(primary_key=True)
    household_id: Mapped[int] = mapped_column(ForeignKey("households.id", ondelete="CASCADE"))
    product_id: Mapped[int]
    # A plain string, so that another kind needs no migration.
    kind: Mapped[str] = mapped_column(String(32))
    # Made up by whoever sends the request, to recognise it when it comes twice.
    request_id: Mapped[uuid.UUID | None]
    user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    undone_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    undone_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), index=True
    )


class BatchState(Base):
    """A batch right before or right after a change. Without a row before, the change added the
    batch, and without one after, it used the batch up or removed it."""

    __tablename__ = "batch_states"
    __table_args__ = (
        # As for the batch itself. So when a location is removed, undoing does not bring it back.
        ForeignKeyConstraint(
            ["household_id", "location_id"],
            ["locations.household_id", "locations.id"],
            name="fk_batch_states_location",
            ondelete="SET NULL (location_id)",
        ),
        # Also finds everything of a household.
        Index("ix_batch_states_location", "household_id", "location_id"),
    )

    change_id: Mapped[int] = mapped_column(
        ForeignKey("stock_changes.id", ondelete="CASCADE"), primary_key=True
    )
    # Not a foreign key, because the batch can be gone.
    batch_id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    is_after: Mapped[bool] = mapped_column(primary_key=True)
    household_id: Mapped[int] = mapped_column(ForeignKey("households.id", ondelete="CASCADE"))
    location_id: Mapped[int | None]
    quantity: Mapped[Decimal] = mapped_column(Numeric(7, 2))
    unit: Mapped[str] = mapped_column(ForeignKey("units.code"))
    expires_on: Mapped[date | None]
    opened_on: Mapped[date | None]
