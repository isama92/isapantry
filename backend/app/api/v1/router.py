"""Every route of the API. A route for admins only goes under /admin and takes AdminUser."""

from fastapi import APIRouter

from app.api.responses import ADMIN_ONLY, UNAUTHENTICATED
from app.api.v1 import (
    admin_users,
    auth,
    batches,
    expiring,
    health,
    households,
    invitations,
    locations,
    pantry,
    products,
    profile,
    shopping_list,
    sso,
    stock_changes,
)

api_router = APIRouter()
api_router.include_router(health.router, tags=["health"])
api_router.include_router(auth.router, prefix="/auth", tags=["auth"])
api_router.include_router(sso.router, prefix="/auth/oidc", tags=["auth"])
api_router.include_router(
    profile.router, prefix="/profile", tags=["profile"], responses=UNAUTHENTICATED
)
api_router.include_router(
    households.router, prefix="/households", tags=["households"], responses=UNAUTHENTICATED
)
api_router.include_router(
    pantry.router,
    prefix="/households/{household_id}/pantry",
    tags=["pantry"],
    responses=UNAUTHENTICATED,
)
api_router.include_router(
    expiring.router,
    prefix="/households/{household_id}/expiring",
    tags=["expiring"],
    responses=UNAUTHENTICATED,
)
api_router.include_router(
    products.router,
    prefix="/households/{household_id}/products",
    tags=["products"],
    responses=UNAUTHENTICATED,
)
api_router.include_router(
    locations.router,
    prefix="/households/{household_id}/locations",
    tags=["locations"],
    responses=UNAUTHENTICATED,
)
api_router.include_router(
    batches.router,
    prefix="/households/{household_id}/batches",
    tags=["batches"],
    responses=UNAUTHENTICATED,
)
api_router.include_router(
    stock_changes.router,
    prefix="/households/{household_id}/stock-changes",
    tags=["stock-changes"],
    responses=UNAUTHENTICATED,
)
api_router.include_router(
    shopping_list.router,
    prefix="/households/{household_id}/shopping-list",
    tags=["shopping-list"],
    responses=UNAUTHENTICATED,
)
api_router.include_router(
    invitations.router, prefix="/invitations", tags=["invitations"], responses=UNAUTHENTICATED
)
api_router.include_router(
    admin_users.router, prefix="/admin/users", tags=["admin-users"], responses=ADMIN_ONLY
)
