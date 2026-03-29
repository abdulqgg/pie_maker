import base64
import os
import time
from threading import Lock
from typing import Any

import httpx
from dotenv import load_dotenv

load_dotenv()

API_KEY = os.getenv("T212_API_KEY")
API_SECRET = os.getenv("T212_API_SECRET")
BASE_URL = os.getenv("T212_BASE_URL", "https://live.trading212.com/api/v0")
INSTRUMENT_CACHE_TTL_SECONDS = 600

_instrument_cache: dict[str, Any] = {
    "data": None,
    "expires_at": 0.0,
}
_instrument_cache_lock = Lock()


class T212ClientError(Exception):
    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def make_auth_header() -> dict[str, str]:
    if not API_KEY:
        raise ValueError("T212_API_KEY is not set in environment variables")
    if not API_SECRET:
        raise ValueError("T212_API_SECRET is not set in environment variables")

    credentials = f"{API_KEY}:{API_SECRET}"
    encoded = base64.b64encode(credentials.encode("utf-8")).decode("utf-8")
    return {"Authorization": f"Basic {encoded}"}


def _safe_json(response: httpx.Response) -> Any:
    try:
        return response.json()
    except ValueError:
        return None


def _error_detail(response: httpx.Response) -> str:
    payload = _safe_json(response)

    if isinstance(payload, dict):
        for key in ("detail", "message", "error"):
            value = payload.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()

    text = response.text.strip()
    if text:
        return text

    return f"Trading 212 returned HTTP {response.status_code}."


def _request(method: str, path: str, *, params: dict[str, Any] | None = None, json: Any = None) -> Any:
    try:
        response = httpx.request(
            method,
            f"{BASE_URL}{path}",
            headers=make_auth_header(),
            params=params,
            json=json,
            timeout=20.0,
        )
    except ValueError as error:
        raise T212ClientError(status_code=500, detail=str(error)) from error
    except httpx.RequestError as error:
        raise T212ClientError(
            status_code=502,
            detail=f"Trading 212 request failed: {error}",
        ) from error

    if response.status_code == 429:
        raise T212ClientError(
            status_code=429,
            detail="Trading 212 rate limit hit. Wait a moment and try again.",
        )

    if response.is_error:
        raise T212ClientError(
            status_code=response.status_code,
            detail=_error_detail(response),
        )

    return _safe_json(response)


def get_pies() -> list[dict[str, Any]]:
    return _request("GET", "/equity/pies") or []


def get_pie(pie_id: int) -> dict[str, Any]:
    pie = _request("GET", f"/equity/pies/{pie_id}")
    if not isinstance(pie, dict):
        raise T212ClientError(status_code=502, detail="Trading 212 returned an invalid pie response.")
    return pie


def update_pie(pie_id: int, data: dict[str, Any]) -> dict[str, Any]:
    updated = _request("POST", f"/equity/pies/{pie_id}", json=data)
    if not isinstance(updated, dict):
        raise T212ClientError(status_code=502, detail="Trading 212 returned an invalid update response.")
    return updated


def get_instruments(*, force_refresh: bool = False) -> list[dict[str, Any]]:
    now = time.time()

    with _instrument_cache_lock:
        cached = _instrument_cache["data"]
        expires_at = _instrument_cache["expires_at"]

        if not force_refresh and isinstance(cached, list) and now < expires_at:
            return cached

    instruments = _request("GET", "/equity/metadata/instruments")
    if not isinstance(instruments, list):
        raise T212ClientError(status_code=502, detail="Trading 212 returned an invalid instruments response.")

    with _instrument_cache_lock:
        _instrument_cache["data"] = instruments
        _instrument_cache["expires_at"] = now + INSTRUMENT_CACHE_TTL_SECONDS

    return instruments


def search_instruments(
    *,
    query: str = "",
    tickers: list[str] | None = None,
    limit: int = 20,
) -> list[dict[str, Any]]:
    instruments = get_instruments()
    normalized_tickers = [ticker.strip().upper() for ticker in tickers or [] if ticker.strip()]

    if normalized_tickers:
        by_ticker = {instrument.get("ticker"): instrument for instrument in instruments}
        return [by_ticker[ticker] for ticker in normalized_tickers if ticker in by_ticker]

    normalized_query = query.strip().lower()
    if not normalized_query:
        return []

    def sort_key(instrument: dict[str, Any]) -> tuple[int, int, str]:
        ticker = str(instrument.get("ticker", "")).lower()
        name = str(instrument.get("name", "")).lower()
        short_name = str(instrument.get("shortName", "")).lower()

        if ticker == normalized_query:
            rank = 0
        elif ticker.startswith(normalized_query):
            rank = 1
        elif name.startswith(normalized_query) or short_name.startswith(normalized_query):
            rank = 2
        elif normalized_query in ticker:
            rank = 3
        elif normalized_query in name or normalized_query in short_name:
            rank = 4
        else:
            rank = 5

        return (rank, len(ticker), ticker)

    filtered = [
        instrument
        for instrument in instruments
        if normalized_query in str(instrument.get("ticker", "")).lower()
        or normalized_query in str(instrument.get("name", "")).lower()
        or normalized_query in str(instrument.get("shortName", "")).lower()
        or normalized_query in str(instrument.get("isin", "")).lower()
    ]

    filtered.sort(key=sort_key)
    return filtered[:limit]
