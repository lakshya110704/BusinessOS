"""FastAPI application entry point for BusinessOS."""
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from app.api import health, khata, webhook
from app.config import settings
from app.utils.logger import get_logger

logger = get_logger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    logger.info("startup", extra={"event": "app_startup", "environment": settings.ENVIRONMENT})
    scheduler = None
    try:
        from app.scheduler.jobs import start_scheduler
        scheduler = start_scheduler()
    except Exception:
        logger.exception("scheduler_start_failed")
    yield
    # Shutdown
    if scheduler is not None:
        scheduler.shutdown(wait=False)
    logger.info("shutdown", extra={"event": "app_shutdown"})


app = FastAPI(title="BusinessOS", version="0.1.0", lifespan=lifespan)

app.include_router(health.router)
app.include_router(webhook.router)
app.include_router(khata.router)

# The khata web app. Same origin as its API, so no CORS is needed.
_KHATA_WEB = Path(__file__).resolve().parent.parent / "web" / "khata" / "public"
app.mount("/khata", StaticFiles(directory=_KHATA_WEB, html=True), name="khata")


@app.get("/")
async def root():
    return {"service": "BusinessOS", "status": "running"}
