"""The application: one page, the two claim routes and the webhook route."""

import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse
from fastapi.templating import Jinja2Templates

import webhooks
from abusezero_client import rest_client
from routes import evaluate_first, grant_first
from your_app import current_user, open_claim_id

templates = Jinja2Templates(directory=Path(__file__).parent / "templates")


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    yield
    await rest_client.aclose()


app = FastAPI(lifespan=lifespan)
app.include_router(evaluate_first.router)
app.include_router(grant_first.router)
app.include_router(webhooks.router)


@app.get("/start-trial", response_class=HTMLResponse)
def start_trial_page(request: Request) -> HTMLResponse:
    user = current_user(request)

    # Your server issues the claim ID and renders it into the page, so the browser
    # and your server use the same one. A publishable key is safe in page code.
    return templates.TemplateResponse(
        request,
        "start_trial.html",
        {
            "claim_id": open_claim_id(user.id),
            "publishableKey": os.environ["ABUSEZERO_PUBLISHABLE_KEY"],
        },
    )
