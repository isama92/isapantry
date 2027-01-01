"""proof

Revision ID: aaaaaaaaaaaa
Revises: 0cf2f4c9a1d7

"""

from alembic import op

revision = "aaaaaaaaaaaa"
down_revision = "0cf2f4c9a1d7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("SELECT 1")


def downgrade() -> None:
    pass
