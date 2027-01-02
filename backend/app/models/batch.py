from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Numeric,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class Batch(Base):
    """Packs of one product that are in the house, and that share a date and a place."""

    __tablename__ = "batches"
    __table_args__ = (
        # With the household in both keys, the product and the location are always of the same one.
        ForeignKeyConstraint(
            ["household_id", "product_id"],
            ["products.household_id", "products.id"],
            name="fk_batches_product",
            ondelete="CASCADE",
        ),
        # Removing a location keeps the food. Only the location is emptied, not the household.
        ForeignKeyConstraint(
            ["household_id", "location_id"],
            ["locations.household_id", "locations.id"],
            name="fk_batches_location",
            ondelete="SET NULL (location_id)",
        ),
        CheckConstraint("quantity > 0", name="quantity_positive"),
        CheckConstraint("opened_on IS NULL OR quantity <= 1", name="opened_is_one_pack"),
        # Both also find the batches of a household.
        Index("ix_batches_product", "household_id", "product_id"),
        Index("ix_batches_location", "household_id", "location_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    household_id: Mapped[int] = mapped_column(ForeignKey("households.id", ondelete="CASCADE"))
    product_id: Mapped[int]
    location_id: Mapped[int | None]
    quantity: Mapped[Decimal] = mapped_column(Numeric(7, 2))
    unit: Mapped[str] = mapped_column(ForeignKey("units.code"))
    expires_on: Mapped[date | None]
    # The day in the household on which this pack was opened. Null is a batch that is still closed.
    opened_on: Mapped[date | None]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
