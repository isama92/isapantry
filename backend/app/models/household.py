from datetime import datetime
from enum import StrEnum

from sqlalchemy import DateTime, ForeignKey, Index, String, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class HouseholdRole(StrEnum):
    """What somebody may do in one household. A member may do everything in the pantry. Only the
    owner manages the household itself: its name, its timezone and who is in it."""

    owner = "owner"
    member = "member"


class Household(Base):
    """Who owns it is in `household_members`, and nowhere else."""

    __tablename__ = "households"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255))
    # An IANA name, checked by the schemas. The calendar day of the household follows from it.
    timezone: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class HouseholdMember(Base):
    __tablename__ = "household_members"
    __table_args__ = (
        # Two owners are impossible. That there is one at all is up to app/core/households.py.
        Index(
            "uq_household_members_owner",
            "household_id",
            unique=True,
            postgresql_where=text("role = 'owner'"),
        ),
    )

    household_id: Mapped[int] = mapped_column(
        ForeignKey("households.id", ondelete="CASCADE"), primary_key=True
    )
    # The primary key starts with the household, so it cannot find the households of a user.
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    # A plain string, so that another role needs no migration.
    role: Mapped[str] = mapped_column(String(32))
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # When this user last chose to look at this household. The latest one is their current
    # household, see `current_household_id` in app/core/households.py.
    chosen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class HouseholdInvitation(Base):
    """A link that lets one person join. The row is deleted when the link is used or revoked, and
    only a hash of its token is stored, so the table cannot be used to join."""

    __tablename__ = "household_invitations"

    id: Mapped[int] = mapped_column(primary_key=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    household_id: Mapped[int] = mapped_column(
        ForeignKey("households.id", ondelete="CASCADE"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
