from pydantic_settings import BaseSettings

# Anything else counts as production, so a missing or misspelled value is on the strict side.
DEV_ENVIRONMENTS = frozenset({"dev", "development", "local", "test", "testing"})


class Settings(BaseSettings):
    # Gates the `seed` command and the check in app/core/startup.py.
    environment: str = "prod"

    # No default on purpose. Every checkout has its own database port, so a default would
    # point tools on the host at the database of another checkout. The +asyncpg scheme is
    # required.
    database_url: str

    # No default either, because a wrong value is quiet: the login throttle allows every
    # attempt when it cannot reach Redis.
    redis_url: str

    # The Secure flag of the session cookie. Development runs over plain HTTP and has to
    # switch it off.
    cookies_secure: bool = True

    # Failed logins per email address and per client IP, within the window, before the next
    # one gets a 429. The IP limit is higher, because a household shares one address.
    login_max_attempts: int = 5
    login_ip_max_attempts: int = 20
    login_attempt_window: int = 900  # seconds

    # Where people open the application, such as https://pantry.example.com. Only used for the
    # address that a single sign-on comes back to.
    app_base_url: str | None = None

    # An OpenID Connect provider for single sign-on. Without all three, and APP_BASE_URL, there is
    # only the password login.
    oidc_issuer: str | None = None
    oidc_client_id: str | None = None
    oidc_client_secret: str | None = None
    # The name on the login button.
    oidc_provider_name: str = ""

    # Read the client IP from the proxy's headers. Only safe behind a proxy that sets them
    # itself, because anybody else can send them too.
    trust_forwarded_for: bool = False


settings = Settings()


def is_dev_environment() -> bool:
    return settings.environment.lower() in DEV_ENVIRONMENTS
