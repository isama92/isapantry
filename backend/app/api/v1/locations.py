"""The places in a household where food is kept. Everybody in it may do all of this."""

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import MyHousehold, RowId, SessionDep
from app.api.names import commit_name
from app.api.responses import HOUSEHOLD_NOT_FOUND, refusal
from app.core.households import lock_household
from app.models import Location
from app.schemas import LocationCreate, LocationRead, LocationUpdate

router = APIRouter()

NOT_FOUND = refusal(404, "No household with this id that the user is in, or no such location in it")
NAME_TAKEN = refusal(409, "Another location already has this name")


async def _save(session: AsyncSession, location: Location) -> Location:
    if not await commit_name(session):
        raise HTTPException(status.HTTP_409_CONFLICT, "A location with this name already exists")
    return location


@router.get("", response_model=list[LocationRead], responses=HOUSEHOLD_NOT_FOUND)
async def list_locations(access: MyHousehold, session: SessionDep) -> list[Location]:
    """In the order in which they were added, so that a new name moves nothing."""
    locations = await session.scalars(
        select(Location).where(Location.household_id == access.household.id).order_by(Location.id)
    )
    return list(locations)


@router.post(
    "",
    response_model=LocationRead,
    status_code=status.HTTP_201_CREATED,
    responses=HOUSEHOLD_NOT_FOUND | NAME_TAKEN,
)
async def create_location(
    payload: LocationCreate, access: MyHousehold, session: SessionDep
) -> Location:
    location = Location(household_id=access.household.id, name=payload.name)
    session.add(location)
    return await _save(session, location)


@router.patch("/{location_id}", response_model=LocationRead, responses=NOT_FOUND | NAME_TAKEN)
async def update_location(
    location_id: RowId, payload: LocationUpdate, access: MyHousehold, session: SessionDep
) -> Location:
    household_id = access.household.id
    # One new name at a time, for the same reason as in `update_product`.
    await lock_household(session, household_id)
    location = await session.scalar(
        select(Location)
        .where(Location.id == location_id, Location.household_id == household_id)
        .with_for_update(key_share=True)
    )
    if location is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Location not found")
    if payload.name is not None:
        location.name = payload.name
    return await _save(session, location)


@router.delete("/{location_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND)
async def delete_location(location_id: RowId, access: MyHousehold, session: SessionDep) -> None:
    # One statement, so that the second of two people finds nothing instead of an error.
    deleted = await session.scalar(
        delete(Location)
        .where(Location.id == location_id, Location.household_id == access.household.id)
        .returning(Location.id)
    )
    if deleted is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Location not found")
    await session.commit()
