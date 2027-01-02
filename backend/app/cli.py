"""Management commands, run as `python -m app.cli <command>` in the backend container."""

import argparse
import asyncio
import getpass
import sys

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import is_dev_environment, settings
from app.core.households import settle_ownership
from app.core.rate_limit import clear_login_throttle
from app.core.security import hash_password
from app.core.sessions import end_sessions
from app.db.redis import redis_client
from app.db.seed import SEED_PASSWORD, seed
from app.db.session import async_session_factory
from app.models import User, UserStatus
from app.schemas import UserCreate


async def init_admin(session: AsyncSession, admin: UserCreate) -> str:
    """Creates the first admin, or gives access back when no active admin is left.

    Does nothing while there is an active admin, so a deploy script can run it every time.
    """
    active_admins = select(User.id).where(User.is_admin, User.status == UserStatus.active)
    if await session.scalar(active_admins.limit(1)) is not None:
        return "an active admin already exists, nothing to do"

    user = await session.scalar(select(User).where(User.email == admin.email))
    if user is None:
        session.add(
            User(
                **admin.model_dump(exclude={"password"}),
                password_hash=hash_password(admin.password),
            )
        )
        result = f"created admin {admin.email}"
    else:
        # The name stays, because this is about access and not about who it is.
        user.is_admin = True
        user.status = UserStatus.active
        user.password_hash = hash_password(admin.password)
        # Somebody else may be behind the old link.
        user.oidc_issuer = user.oidc_subject = None
        # An old session must not come back as the session of an admin.
        await end_sessions(session, user.id)
        await settle_ownership(session, user.id)
        result = f"{admin.email} is an active admin again, with a new password and no sessions"
    await session.commit()
    return result


async def unlink_sso(session: AsyncSession, email: str) -> str | None:
    """Forgets who a user is at the single sign-on provider. None when there is no such user."""
    user = await session.scalar(select(User).where(User.email == email).with_for_update())
    if user is None:
        return None
    if user.oidc_subject is None:
        return f"{email} was not linked to single sign-on, nothing changed"
    user.oidc_issuer = user.oidc_subject = None
    # The wrong person may have come in through the link.
    await end_sessions(session, user.id)
    await session.commit()
    return f"{email} was linked to single sign-on and is not any more, and is signed out everywhere"


def _ask_password() -> str:
    password = getpass.getpass("Password: ")
    if getpass.getpass("Repeat password: ") != password:
        sys.exit("error: the passwords are not the same")
    return password


async def _init(args: argparse.Namespace) -> str:
    try:
        # The same rules as in the API.
        admin = UserCreate(
            email=args.email,
            first_name=args.first_name,
            last_name=args.last_name,
            password=args.password or _ask_password(),
            is_admin=True,
        )
    except ValidationError as exc:
        # Not the exception itself, which contains the password.
        sys.exit("\n".join(f"error: {e['loc'][0]}: {e['msg']}" for e in exc.errors()))
    async with async_session_factory() as session:
        return await init_admin(session, admin)


async def _unlink_sso(args: argparse.Namespace) -> str:
    async with async_session_factory() as session:
        result = await unlink_sso(session, args.email.strip().lower())
    return result or sys.exit("error: no user has this email address")


async def _clear_login_throttle(_: argparse.Namespace) -> str:
    try:
        return f"removed {await clear_login_throttle(redis_client)} login counters"
    finally:
        await redis_client.aclose()


async def _seed(_: argparse.Namespace) -> str:
    if not is_dev_environment():
        sys.exit(f"error: {settings.environment!r} is not a development environment")
    async with async_session_factory() as session:
        added = await seed(session)
    return f"added {', '.join(added) or 'nothing'} (password: {SEED_PASSWORD})"


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    commands = parser.add_subparsers(required=True)

    init = commands.add_parser(
        "init",
        help="create the first admin, or restore one (with a new password) if none is active",
    )
    init.add_argument("--email", required=True)
    init.add_argument("--first-name", required=True)
    init.add_argument("--last-name", required=True)
    init.add_argument("--password", help="asked for when left out, which is safer")
    init.set_defaults(run=_init)

    unlink = commands.add_parser(
        "unlink-sso",
        help="undo the link of a user with the single sign-on provider, and sign them out",
    )
    unlink.add_argument("--email", required=True)
    unlink.set_defaults(run=_unlink_sso)

    clear = commands.add_parser("clear-login-throttle", help="lift every login limit right away")
    clear.set_defaults(run=_clear_login_throttle)

    seed_parser = commands.add_parser(
        "seed",
        help="add fake users, households, products, locations and batches, only in development",
    )
    seed_parser.set_defaults(run=_seed)

    args = parser.parse_args()
    print(asyncio.run(args.run(args)))


if __name__ == "__main__":
    main()
