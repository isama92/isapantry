from sqlalchemy import CheckConstraint, Column, ForeignKey, Integer, MetaData, Table
from sqlalchemy.dialects import postgresql
from sqlalchemy.schema import CreateIndex, CreateTable

from app.db.base import Base


def test_constraints_get_predictable_names() -> None:
    # A separate MetaData with the same rules, so that these tables do not join the real ones.
    metadata = MetaData(naming_convention=Base.metadata.naming_convention)
    Table("shelf", metadata, Column("id", Integer, primary_key=True))
    jar = Table(
        "jar",
        metadata,
        Column("id", Integer, primary_key=True),
        Column("shelf_id", ForeignKey("shelf.id"), index=True),
        Column("label", Integer, unique=True),
        CheckConstraint("label > 0", name="label_positive"),
    )

    table_sql = str(CreateTable(jar).compile(dialect=postgresql.dialect()))
    (index,) = jar.indexes
    index_sql = str(CreateIndex(index).compile(dialect=postgresql.dialect()))

    assert "CONSTRAINT pk_jar PRIMARY KEY" in table_sql
    assert "CONSTRAINT fk_jar_shelf_id_shelf FOREIGN KEY" in table_sql
    assert "CONSTRAINT uq_jar_label UNIQUE" in table_sql
    assert "CONSTRAINT ck_jar_label_positive CHECK" in table_sql
    assert "CREATE INDEX ix_jar_shelf_id " in index_sql
