import unicodedata
from datetime import datetime
from typing import Annotated
from zoneinfo import available_timezones

from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field

from app.schemas.common import MAX_ID
from app.schemas.user import Language, Name

# "Factory" is in the tz database but is not a place, and browsers refuse it. The `tzdata`
# package is a dependency because Debian leaves out older names that browsers still report, such
# as Asia/Calcutta. Read once, because this walks a directory.
TIMEZONES = frozenset(available_timezones()) - {"Factory", "localtime"}


def _known_timezone(value: str) -> str:
    if value not in TIMEZONES:
        raise ValueError("unknown timezone")
    return value


Timezone = Annotated[str, Field(max_length=64), AfterValidator(_known_timezone)]


def _single_spaces(value: object) -> object:
    return " ".join(value.split()) if isinstance(value, str) else value


# A browser shows several spaces as one, and the owner types over what they see to delete it.
HouseholdName = Annotated[Name, BeforeValidator(_single_spaces)]


def _composed(value: object) -> object:
    # An accent can be a character of its own, and the same name would then be free twice.
    return unicodedata.normalize("NFC", value) if isinstance(value, str) else value


# For what is there once in a household, see app/db/names.py.
UniqueName = Annotated[HouseholdName, BeforeValidator(_composed)]


class HouseholdCreate(BaseModel):
    name: HouseholdName
    # Without a default, because a wrong one would go unnoticed until a date is a day off.
    timezone: Timezone
    # What is on the screen, for the names of the first locations. The one of the account is empty
    # for somebody who never chose, and is not stored here.
    language: Language


class HouseholdUpdate(BaseModel):
    """What the owner may change. A field that is absent or null stays as it is."""

    name: HouseholdName | None = None
    timezone: Timezone | None = None


class HouseholdDelete(BaseModel):
    """The name as the owner typed it, because a delete cannot be undone."""

    name: HouseholdName


class HouseholdRead(BaseModel):
    id: int
    name: str
    timezone: str
    # What the user of this request is here.
    role: str
    member_count: int


class MyHouseholdRead(HouseholdRead):
    # True for exactly one of the households of a user. A preference, and never a permission.
    is_current: bool


class MemberRead(BaseModel):
    """What the members may know about each other. An email address is not part of it."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    first_name: str
    last_name: str
    role: str


class OwnerUpdate(BaseModel):
    user_id: Annotated[int, Field(ge=1, le=MAX_ID)]


class InvitationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    created_at: datetime
    expires_at: datetime


class InvitationCreated(InvitationRead):
    # Only in this answer. The database has just a hash of it.
    token: str


class InvitationToken(BaseModel):
    """In the body and not in the address, so that the token does not end up in an access log."""

    token: Annotated[str, Field(max_length=100)]


class InvitationInfo(BaseModel):
    """What somebody with the link sees before joining."""

    household_name: str
    owner_first_name: str
    already_member: bool
