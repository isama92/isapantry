"""baseline

Empty on purpose. It gives the first real migration a parent, and a fresh database a version
to record, so that the migration on boot can be checked before there are any tables.

Revision ID: 0cf2f4c9a1d7
Revises:
Create Date: 2027-01-01 12:00:00

"""

from collections.abc import Sequence

revision: str = "0cf2f4c9a1d7"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
