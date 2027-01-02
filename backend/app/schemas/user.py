from typing import Annotated, Literal

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    StringConstraints,
)

from app.models.user import UserStatus

# Stored and compared in lower case, so that the case somebody types does not matter.
NormalisedEmail = Annotated[EmailStr, AfterValidator(str.lower)]
# Postgres cannot store this character in a text.
NO_NUL = r"^[^\x00]*$"
Name = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255, pattern=NO_NUL)
]
NewPassword = Annotated[str, Field(min_length=8)]
# The same set as in frontend/src/i18n/languages.ts.
Language = Literal["en", "it"]
# The same sets as in frontend/src/lib/themes.ts.
# "device" is Latte or Mocha, whatever the device is set to.
Theme = Literal["device", "latte", "frappe", "macchiato", "mocha"]
Accent = Literal[
    "rosewater",
    "flamingo",
    "pink",
    "mauve",
    "red",
    "maroon",
    "peach",
    "yellow",
    "green",
    "teal",
    "sky",
    "sapphire",
    "blue",
    "lavender",
]


class LoginRequest(BaseModel):
    email: NormalisedEmail
    password: str
    remember: bool = False


class AuthMethods(BaseModel):
    """What the login page offers next to the password."""

    # The name for the button, or null without a provider.
    sso_provider: str | None


class UserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    first_name: str
    last_name: str
    is_admin: bool
    status: str
    language: str | None
    theme: str | None
    accent_color: str | None


class UserCreate(BaseModel):
    email: NormalisedEmail
    first_name: Name
    last_name: Name
    password: NewPassword
    is_admin: bool = False


class UserUpdate(BaseModel):
    """What an admin may change. A field that is absent or null stays as it is."""

    email: NormalisedEmail | None = None
    first_name: Name | None = None
    last_name: Name | None = None
    password: NewPassword | None = None
    is_admin: bool | None = None
    status: UserStatus | None = None


class ProfileUpdate(BaseModel):
    """What users may change about themselves. A new password needs the current one.

    An absent field stays as it is, and so does null, except that a null theme or accent colour
    brings the default back."""

    first_name: Name | None = None
    last_name: Name | None = None
    language: Language | None = None
    theme: Theme | None = None
    accent_color: Accent | None = None
    current_password: str | None = None
    new_password: NewPassword | None = None
