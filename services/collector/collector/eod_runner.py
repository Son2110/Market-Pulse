"""Explicit, single-date local EOD runner supporting baskets, pacing, error policies, and file locks."""

from __future__ import annotations

import copy
import math
import os
import socket
import time
from collections.abc import Sequence
from datetime import datetime, timezone
from pathlib import Path

from scripts.symbol_registry import HOT_BASKET_SYMBOLS, REGISTERED_SYMBOLS
from collector.transport import delivery_envelope, submit, validate_submission_options
from collector.vnstock_adapter import AdapterError, collect, error_code, validate_request


LOCK_ADDRESS = ("127.0.0.1", 47831)
SYMBOLS = ("FPT", "VNINDEX")
BASKETS = {
    "core": SYMBOLS,
    "hot": HOT_BASKET_SYMBOLS,
    "all": REGISTERED_SYMBOLS,
}
SAFE_PROVIDER_ERRORS = frozenset({
    "provider_not_installed", "rate_limited", "access_blocked", "provider_transport_error",
    "malformed_provider_response", "provider_error", "unsupported_provider_version",
    "unexpected_provider", "provider_process_error", "provider_timeout", "invalid_observed_contract",
    "invalid_provider_number", "invalid_provider_time",
})
FATAL_PROVIDER_ERRORS = frozenset({
    "provider_not_installed", "rate_limited", "access_blocked", "unsupported_provider_version",
})
MAX_DELAY_SECONDS = 30.0
_REGISTERED_SET = frozenset(REGISTERED_SYMBOLS)
_sleep = time.sleep


class EodError(ValueError):
    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


class LocalRunLock:
    """A bind-only lease shared by cooperating runs in one host network namespace."""

    def __init__(self, *, _address: tuple[str, int] = LOCK_ADDRESS):
        self._address = _address
        self._socket = None

    def __enter__(self):
        lease = None
        try:
            lease = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            lease.set_inheritable(False)
            if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
                lease.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            lease.bind(self._address)
        except OSError:
            if lease is not None:
                lease.close()
            raise EodError("overlap_lock_unavailable") from None
        self._socket = lease
        return self

    def __exit__(self, *_):
        if self._socket is not None:
            self._socket.close()
            self._socket = None


class FileRunLock:
    """A non-blocking exclusive file lease usable across containers sharing a mounted volume."""

    def __init__(self, path: str | Path):
        self._path = Path(path) if isinstance(path, (str, Path)) else None
        self._fd: int | None = None

    def __enter__(self):
        if self._path is None or not str(self._path).strip() or self._path.is_dir():
            raise EodError("overlap_lock_unavailable")
        fd = None
        try:
            flags = os.O_CREAT | os.O_RDWR
            if hasattr(os, "O_BINARY"):
                flags |= os.O_BINARY
            fd = os.open(self._path, flags, 0o600)
            os.set_inheritable(fd, False)
            if os.name == "nt":
                import msvcrt
                os.lseek(fd, 0, os.SEEK_SET)
                msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            if fd is not None:
                os.close(fd)
            raise EodError("overlap_lock_unavailable") from None
        self._fd = fd
        return self

    def __exit__(self, *_):
        if self._fd is not None:
            fd = self._fd
            self._fd = None
            try:
                if os.name == "nt":
                    import msvcrt
                    os.lseek(fd, 0, os.SEEK_SET)
                    msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(fd, fcntl.LOCK_UN)
            except OSError:
                pass
            finally:
                os.close(fd)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _resolve_symbols(basket: str | None, symbols: Sequence[str] | None) -> tuple[str, ...]:
    if basket is not None and symbols is not None:
        raise EodError("invalid_symbol_selection")
    if basket is not None:
        if not isinstance(basket, str) or basket not in BASKETS:
            raise EodError("invalid_symbol_selection")
        return BASKETS[basket]
    if symbols is None:
        return SYMBOLS
    if isinstance(symbols, (str, bytes)) or not isinstance(symbols, Sequence):
        raise EodError("invalid_symbol_selection")
    if not symbols or len(symbols) > len(REGISTERED_SYMBOLS):
        raise EodError("invalid_symbol_selection")
    resolved: list[str] = []
    seen: set[str] = set()
    for raw in symbols:
        if not isinstance(raw, str):
            raise EodError("invalid_symbol_selection")
        symbol = raw.strip().upper()
        if not symbol or symbol not in _REGISTERED_SET or symbol in seen:
            raise EodError("invalid_symbol_selection")
        seen.add(symbol)
        resolved.append(symbol)
    return tuple(resolved)


def _validate(enable_eod: bool, target_date: str, submit_enabled: bool,
              poll_seconds: int | None, delivery_retries: int | None,
              basket: str | None, symbols: Sequence[str] | None,
              delay_seconds: float | None, continue_on_symbol_error: bool,
              lock_file: str | Path | None) -> tuple[int, int, tuple[str, ...], float]:
    if enable_eod is not True:
        raise EodError("eod_opt_in_required")
    selected_symbols = _resolve_symbols(basket, symbols)
    try:
        validate_request(selected_symbols[0], target_date, target_date)
    except AdapterError:
        raise EodError("invalid_target_date") from None
    if not isinstance(submit_enabled, bool):
        raise EodError("invalid_submission_configuration")
    if not submit_enabled and (poll_seconds is not None or delivery_retries is not None):
        raise EodError("submit_required")
    poll = 0 if poll_seconds is None else poll_seconds
    retries = 0 if delivery_retries is None else delivery_retries
    if isinstance(retries, bool) or not isinstance(retries, int) or retries not in (0, 1):
        raise EodError("invalid_delivery_retries")
    if submit_enabled:
        try:
            validate_submission_options(poll_seconds=poll)
        except ValueError:
            raise EodError("invalid_submission_configuration") from None
    if delay_seconds is None:
        delay = 0.0
    else:
        if isinstance(delay_seconds, bool) or not isinstance(delay_seconds, (int, float)):
            raise EodError("invalid_delay_seconds")
        delay = float(delay_seconds)
        if not math.isfinite(delay) or delay < 0.0 or delay > MAX_DELAY_SECONDS:
            raise EodError("invalid_delay_seconds")
    if not isinstance(continue_on_symbol_error, bool):
        raise EodError("invalid_error_policy")
    if lock_file is not None and (not isinstance(lock_file, (str, Path)) or not str(lock_file).strip()):
        raise EodError("overlap_lock_unavailable")
    return poll, retries, selected_symbols, delay


def _deliver(document: dict, poll: int, retries: int) -> dict:
    # Identity and collection time remain unchanged throughout in-memory recovery.
    envelope = delivery_envelope(document)
    outcome = {"state": "unknown", "deliveryId": envelope["deliveryId"],
               "payloadDigest": envelope["payloadDigest"], "attempts": 0}
    for attempt in range(retries + 1):
        outcome["attempts"] = attempt + 1
        try:
            receipt = submit(document, envelope["deliveryId"], poll)
        except ValueError as error:
            outcome["errorCode"] = "submission_unacknowledged"
            # The shared transport exposes only this fixed request-failure category.
            if str(error) == "Ingestion request failed":
                continue
            return outcome
        outcome.pop("errorCode", None)
        outcome["state"] = {"success": "persisted", "failure": "failed"}.get(receipt["status"], "pending")
        outcome["receiptStatus"] = receipt["status"]
        outcome["counts"] = receipt["counts"]
        return outcome
    return outcome


def _status(results: list[dict], submit_enabled: bool, expected_count: int) -> str:
    collected = [row for row in results if row["collection"]["state"] == "collected"]
    if len(collected) != expected_count:
        if collected:
            return "partial"
        return "no_data" if all(row["collection"]["state"] == "no_data" for row in results) else "failed"
    if not submit_enabled:
        return "collected"
    states = [row["delivery"]["state"] for row in results]
    if all(state == "persisted" for state in states):
        return "persisted"
    if "unknown" in states:
        return "unknown"
    if "failed" in states:
        return "failed" if all(state == "failed" for state in states) else "partial"
    return "pending"


def run(*, enable_eod: bool = False, target_date: str, submit_enabled: bool = False,
        poll_seconds: int | None = None, delivery_retries: int | None = None,
        basket: str | None = None, symbols: Sequence[str] | None = None,
        delay_seconds: float | None = None, continue_on_symbol_error: bool = False,
        lock_file: str | Path | None = None, verify_persisted=None) -> dict:
    """Collect each selected symbol once; optional delivery recovery never recollects it."""
    poll, retries, selected_symbols, delay = _validate(
        enable_eod, target_date, submit_enabled, poll_seconds, delivery_retries,
        basket, symbols, delay_seconds, continue_on_symbol_error, lock_file,
    )
    results = []
    started = _now()
    lock = FileRunLock(lock_file) if lock_file is not None else LocalRunLock()
    with lock:
        stop = False
        stop_code = "previous_collection_failed"
        for index, symbol in enumerate(selected_symbols):
            result = {"symbol": symbol, "collection": {"state": "skipped"},
                      "delivery": {"state": "not_submitted", "attempts": 0}}
            results.append(result)
            if stop:
                result["collection"]["errorCode"] = stop_code
                continue
            if index > 0 and delay > 0:
                _sleep(delay)
            collection_started = _now()
            try:
                document, _metadata = collect(symbol, target_date, target_date, timeout_seconds=45)
            except Exception as error:
                code = error_code(error)
                safe_code = code if code in SAFE_PROVIDER_ERRORS else "provider_error"
                result["collection"] = {"state": "failed", "startedAt": collection_started,
                                        "finishedAt": _now(), "errorCode": safe_code}
                if not continue_on_symbol_error or safe_code in FATAL_PROVIDER_ERRORS:
                    stop = True
                    stop_code = "fatal_provider_error" if safe_code in FATAL_PROVIDER_ERRORS else "previous_collection_failed"
                continue
            retained = copy.deepcopy(document)
            count = len(retained["candles"])
            result["collection"] = {"state": "collected" if count else "no_data",
                                    "startedAt": collection_started, "finishedAt": _now(),
                                    "counts": {"assets": len(retained["assets"]), "candles": count}}
            if submit_enabled and count:
                result["delivery"] = _deliver(retained, poll, retries)
                if verify_persisted is not None and result["delivery"]["state"] == "persisted":
                    result["verification"] = verify_persisted(retained, result["delivery"])
    return {"status": _status(results, submit_enabled, len(selected_symbols)), "provider": "KBS", "targetDate": target_date,
            "timezone": "Asia/Ho_Chi_Minh", "sourceAsOf": None, "freshness": "unknown",
            "sessionCalendar": "unverified", "startedAt": started, "finishedAt": _now(), "symbols": results}
