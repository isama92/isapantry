from pydantic import BaseModel, ConfigDict

from app.schemas.household import UniqueName


class LocationCreate(BaseModel):
    name: UniqueName


class LocationUpdate(BaseModel):
    """An absent or null name stays as it is."""

    name: UniqueName | None = None


class LocationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str


class LocationInList(LocationRead):
    # What stays behind without a location when this one is removed.
    batch_count: int
