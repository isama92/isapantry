from datetime import datetime
from enum import StrEnum

from sqlalchemy import DateTime, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class UserStatus(StrEnum):
    active = "active"
    # Deleting a user ends here too. The row stays, because other data will point at it.
    disabled = "disabled"


class User(Base):
    __tablename__ = "users"
    __table_args__ = (UniqueConstraint("oidc_issuer", "oidc_subject"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    # Always lower case, see NormalisedEmail in app/schemas/user.py.
    email: Mapped[str] = mapped_column(String(255), unique=True)
    first_name: Mapped[str] = mapped_column(String(255))
    last_name: Mapped[str] = mapped_column(String(255))
    password_hash: Mapped[str] = mapped_column(String(255))
    is_admin: Mapped[bool] = mapped_column(default=False)
    # Plain strings, with the allowed values checked by the schemas. A new value then needs no
    # migration.
    status: Mapped[str] = mapped_column(String(32), default=UserStatus.active)
    # NULL means that the user never chose one.
    language: Mapped[str | None] = mapped_column(String(32), default=None)
    # NULL follows the device.
    theme: Mapped[str | None] = mapped_column(String(32), default=None)
    # NULL is the default of the frontend.
    accent_color: Mapped[str | None] = mapped_column(String(32), default=None)
    # Who this is at the single sign-on provider, from the first time they signed in with it. A
    # subject is only unique within its issuer, so they belong together.
    oidc_issuer: Mapped[str | None] = mapped_column(String(255), default=None)
    oidc_subject: Mapped[str | None] = mapped_column(String(255), default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
