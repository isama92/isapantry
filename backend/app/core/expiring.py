"""What counts as expiring soon. The line on the overview and the list behind it both ask here, so
that the one always says how long the other is."""

from datetime import date, timedelta

from sqlalchemy import ColumnElement, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute

from app.models import Batch

# Today counts, and so does the day that is this many days after it. The next one does not.
SOON_DAYS = 7


def is_urgent(expires_on: InstrumentedAttribute[date | None], today: date) -> ColumnElement[bool]:
    """Expired, or about to. Something without a date never is."""
    return expires_on <= today + timedelta(days=SOON_DAYS)


async def count_urgent(session: AsyncSession, household_id: int, today: date) -> tuple[int, int]:
    """How many batches have expired, and how many are about to."""
    expired = Batch.expires_on < today
    counts = await session.execute(
        select(func.count().filter(expired), func.count().filter(~expired)).where(
            Batch.household_id == household_id, is_urgent(Batch.expires_on, today)
        )
    )
    expired_total, soon_total = counts.one()
    return expired_total, soon_total
