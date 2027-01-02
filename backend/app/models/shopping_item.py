from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.db.names import unique_name


class ShoppingItem(Base):
    """What somebody said about the shopping list: that they want something, or that it is in the
    basket. What is below its minimum is never stored, because that follows from the stock. So a
    product can be on the list without a row here, and have a row here without being on the list.
    See app/core/shopping.py."""

    __tablename__ = "shopping_items"
    __table_args__ = (
        ForeignKeyConstraint(
            ["household_id", "product_id"],
            ["products.household_id", "products.id"],
            name="fk_shopping_items_product",
            ondelete="CASCADE",
        ),
        CheckConstraint("num_nonnulls(product_id, name) = 1", name="product_or_name"),
        CheckConstraint("quantity > 0", name="quantity_positive"),
        # The same thing by two people is one row. Both also find the rows of a household.
        UniqueConstraint("household_id", "product_id"),
        unique_name("shopping_items"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    household_id: Mapped[int] = mapped_column(ForeignKey("households.id", ondelete="CASCADE"))
    product_id: Mapped[int | None]
    # For something that is not a product, such as candles.
    name: Mapped[str | None] = mapped_column(String(255))
    # How many to buy, for what was added by hand. Always whole ones, whatever unit the stock has.
    quantity: Mapped[int | None]
    # The last change of the stock when somebody added this product by hand, and when somebody
    # ticked it. Zero is before any change, and null is not added by hand or not ticked. Packs that
    # were added after it count, and no longer when that is undone. Something that is no product has
    # zero.
    asked_after: Mapped[int | None]
    ticked_after: Mapped[int | None]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
