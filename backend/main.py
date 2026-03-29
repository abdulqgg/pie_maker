from decimal import Decimal, ROUND_HALF_UP
from typing import List, Literal

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from t212_client import T212ClientError, get_pie, get_pies, search_instruments, update_pie

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_methods=["*"],
    allow_headers=["*"],
)

WEIGHT_STEP = Decimal("0.0001")
LEGACY_INSTRUMENT_ERROR_FRAGMENT = "cannot be found in our equity instruments"
RENAME_REQUIRED_ERROR_FRAGMENT = "rename the pie if you want to apply changes"


class Instrument(BaseModel):
    ticker: str
    weight: float


class UpdatePieRequest(BaseModel):
    name: str
    instruments: List[Instrument]
    dividendCashAction: Literal["REINVEST", "TO_ACCOUNT_CASH"] = "REINVEST"
    goal: float | None = None
    endDate: str | None = None
    icon: str | None = None


def _http_error_from_t212(error: T212ClientError) -> HTTPException:
    return HTTPException(status_code=error.status_code, detail=error.detail)


def _validated_instrument_shares(instruments: List[Instrument]) -> dict[str, float]:
    if not instruments:
        raise HTTPException(status_code=400, detail="A pie needs at least one instrument.")

    shares: dict[str, Decimal] = {}
    total = Decimal("0")

    for instrument in instruments:
        raw_ticker = instrument.ticker
        normalized_ticker = raw_ticker.strip()

        if not normalized_ticker:
            raise HTTPException(status_code=400, detail="Instrument ticker cannot be empty.")

        if raw_ticker in shares:
            raise HTTPException(status_code=400, detail=f"{normalized_ticker} is included more than once.")

        weight = Decimal(str(instrument.weight)).quantize(WEIGHT_STEP, rounding=ROUND_HALF_UP)
        if weight <= 0:
            raise HTTPException(
                status_code=400,
                detail=f"Weight for {normalized_ticker} must be greater than 0%.",
            )

        shares[raw_ticker] = weight
        total += weight

    if total != Decimal("1.0000"):
        raise HTTPException(
            status_code=400,
            detail=f"Weights must add up to 100%. Currently: {(total * 100).quantize(Decimal('0.01'))}%",
        )

    return {ticker: float(weight) for ticker, weight in shares.items()}


def _build_legacy_compatible_payload(body: UpdatePieRequest) -> dict[str, object]:
    return {
        "name": _toggled_pie_name(body.name),
        "instrumentShares": {
            instrument.ticker: instrument.weight
            for instrument in body.instruments
        },
        "dividendCashAction": body.dividendCashAction,
    }


def _toggled_pie_name(name: str) -> str:
    trimmed_name = name.strip()
    if not trimmed_name:
        raise HTTPException(status_code=400, detail="Pie name cannot be empty.")

    return f"{trimmed_name} " if not name.endswith(" ") else trimmed_name


@app.get("/pies")
def list_pies():
    try:
        return get_pies()
    except T212ClientError as error:
        raise _http_error_from_t212(error) from error


@app.get("/pies/{pie_id}")
def get_single_pie(pie_id: int):
    try:
        return get_pie(pie_id)
    except T212ClientError as error:
        raise _http_error_from_t212(error) from error


@app.get("/instruments")
def list_instruments(
    query: str = "",
    tickers: str | None = None,
    limit: int = Query(default=20, ge=1, le=50),
):
    try:
        requested_tickers = [ticker.strip().upper() for ticker in tickers.split(",")] if tickers else None
        requested_tickers = [ticker for ticker in requested_tickers or [] if ticker]
        return search_instruments(query=query, tickers=requested_tickers or None, limit=limit)
    except T212ClientError as error:
        raise _http_error_from_t212(error) from error


@app.post("/pies/{pie_id}")
def update_single_pie(pie_id: int, body: UpdatePieRequest):
    try:
        toggled_name = _toggled_pie_name(body.name)

        if body.goal is not None and body.goal < 0:
            raise HTTPException(status_code=400, detail="Goal must be zero or greater.")

        data = {
            "name": toggled_name,
            "instrumentShares": _validated_instrument_shares(body.instruments),
            "dividendCashAction": body.dividendCashAction,
        }

        if body.goal is not None:
            data["goal"] = body.goal

        if body.endDate:
            data["endDate"] = body.endDate

        if body.icon is not None and body.icon.strip():
            data["icon"] = body.icon.strip()

        return update_pie(pie_id, data)
    except HTTPException:
        raise
    except T212ClientError as error:
        if (
            error.status_code == 400
            and (
                LEGACY_INSTRUMENT_ERROR_FRAGMENT in error.detail.lower()
                or RENAME_REQUIRED_ERROR_FRAGMENT in error.detail.lower()
            )
        ):
            try:
                return update_pie(pie_id, _build_legacy_compatible_payload(body))
            except T212ClientError:
                pass

        raise _http_error_from_t212(error) from error
