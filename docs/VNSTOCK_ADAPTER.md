# Optional Vnstock/KBS adapter — FR-18

## One-time local EOD diagnostic · 03/11/2026

The owner authorized one bounded real-data diagnostic, separate from daily activation/public display/retention. The [diagnostic command](../services/collector/collector/eod_diagnostic.py) reuses the existing runner/transport, retains each document only in RAM through comparison and prints metadata/counts/booleans only. It requires explicit opt-in, one explicit date, a numeric loopback HTTP ingestion endpoint, empty target histories and a uniquely named Compose project. Repeating the command consumes new provider calls; there is no automatic refetch, saved payload, fixture fallback, scheduler or durable resume.

Preflight finds exactly one API/worker under the selected project/service labels, binds the endpoint to that API's published `3001/tcp` loopback port, checks actual worker health via fixed Docker exec arguments, and authenticates with a random nonexistent receipt ID (only exact `404 {error:not_found}` passes). It checks pinned provider imports/versions, observed/ingestion/queue readiness, and both target histories are empty or return exact observed `asset_not_found`. Wrong secret, missing dependency, disabled flag, wrong stack or nonempty target fails before collection. Auth/read probes disable redirects/proxies; only the ingestion auth probe receives a bearer. Shared POST/poll explicitly disables ambient proxies on loopback, preserving external HTTPS behavior.

After terminal success, the helper compares actual UI-facing `/api/observed/assets/:symbol/history` against the retained full candle list (exact OHLC strings, dates, bar IDs/digests, timestamps, units/source/nulls), asset/dataset and receipt counts. It checks history provider/interval/requested range/null source-as-of/unknown completeness, and collection-status selected/success counts, unknown freshness, unverified calendar and null source-as-of. Each symbol's two verification reads share a ten-second wall-clock deadline, including connection, slow headers and body, while the overlap lease stays held. Other diagnostic reads have a five-second wall-clock deadline; socket inactivity also remains bounded to five seconds. Timeout returns safe `local_read_failed` verification metadata. Both symbols must pass for `diagnosticVerified=true`/exit 0; persisted mismatches become `verification_failed`. Partial/no-data/pending/error stay failures. Receipt success does not verify market freshness/finality/rights.

### Manual runbook

Use only for a separately authorized date/scope, with a fresh isolated local project/database and random source-specific ingestion secret. Docker Desktop must run. Use the existing pinned optional provider plus contract dependencies; never install/upgrade automatically. On this workstation, `.venv/vnstock-probe` lacked jsonschema/rfc8785: a temporary **file-backed** launcher appended the existing Python 3.10 user-site (jsonschema) and base `Lib/site-packages` (rfc8785) **after** venv paths, preserving provider dependency precedence. No environment/dependency was modified. Check actual imports, not only `find_spec`; the earlier import failure happened before any provider request.

With a Python environment where those imports succeed, prepare the existing four-service Compose stack in PowerShell (choose unused ports and a fresh suffix):

```powershell
$ErrorActionPreference = 'Stop'
$diagnosticProject = 'mp-eod-diagnostic-your-unique-suffix'
$env:API_PORT = '3029'
$env:MONGODB_PORT = '27229'
$env:REDIS_PORT = '6399'
$env:OBSERVED_READS_ENABLED = 'true'
$env:GOLD_READS_ENABLED = 'false'
$env:INGESTION_SECRET = $null
$diagnosticBytes = New-Object byte[] 32
$diagnosticRng = [Security.Cryptography.RandomNumberGenerator]::Create()
try {
    $diagnosticRng.GetBytes($diagnosticBytes)
    $diagnosticSecret = ([BitConverter]::ToString($diagnosticBytes)).Replace('-', '').ToLowerInvariant()
    if ($diagnosticSecret -notmatch '^[a-f0-9]{64}$' -or $diagnosticSecret -eq ('0' * 64)) {
        throw 'Diagnostic secret generation failed'
    }
    $env:INGESTION_SECRET = $diagnosticSecret
} finally {
    $diagnosticRng.Dispose()
}
$env:INGESTION_ENDPOINT = 'http://127.0.0.1:3029/internal/ingestion/deliveries'
$env:PYTHONPATH = "$PWD;$PWD/services/collector"
$env:VNSTOCK_DISABLE_AGENT_SETUP = '1'
$env:VNSTOCK_TELEMETRY = 'off'
docker compose -p $diagnosticProject up -d --build --wait mongodb redis api worker
python -m collector.eod_diagnostic --enable-local-diagnostic --target-date YYYY-MM-DD --compose-project $diagnosticProject
```

Replace the date placeholder with the specifically authorized canonical date. Bounds are fixed: FPT → VNINDEX serial, 45 seconds/provider, polling 60 seconds, delivery retries zero. Any provider error stops subsequent collection, including denial/challenge/rate limiting. Empty FPT may continue to VNINDEX without becoming success. This runbook does not authorize an automatic second run. The helper does not provision/delete infrastructure: verify project/service/config-path labels, mounts, volume labels/references before `docker compose -p $diagnosticProject down --volumes`; confirm its containers/network/volumes and directly traced anonymous volumes are gone. Remove temporary environment/secret values and close the session. Do not print full Docker inspect/environment/provider responses or prices.

**Observed result:** the single authorized real run for `2026-11-02` collected/persisted one candle per symbol; both exact history comparisons passed, then owned resources were deleted. Later auth/project/proxy guards were tested offline without repeating provider calls. See [evidence and limits](REAL_DATA_CORE_AUDIT.md#real-eod-persisted-history-diagnostic--03112026). This completes the bounded diagnostic feature/sample, not daily activation, all FR-18, the complete product journey or public display.

## Multi-symbol EOD runner options · Phase 3A

`collector.eod_cli` and `collector.eod_runner.run(...)` now support opt-in multi-symbol execution while preserving the default `("FPT", "VNINDEX")` behavior when omitted:

- `--basket {core,hot,all}` selects `core` (`FPT`, `VNINDEX`), `hot` (`HOT_BASKET_SYMBOLS`, currently 30 VN30 equities + `VNINDEX` = 31 symbols), or `all` (all 34 registered symbols).
- `--symbols FPT,VCB,...` selects 1..N unique registered symbols (mutually exclusive with `--basket`).
- `--delay-seconds FLOAT` sleeps between consecutive provider calls (`0`–`30` seconds) to pace requests.
- `--continue-on-symbol-error` skips non-fatal per-symbol failures (`provider_timeout`, `malformed_provider_response`, etc.) and marks aggregate status `partial`, while **always stopping immediately** on fatal provider errors (`rate_limited`, `access_blocked`, `provider_not_installed`, `unsupported_provider_version`).
- `--lock-file PATH` uses a non-blocking exclusive OS file lease (`fcntl.flock` on POSIX / `msvcrt.locking` on Windows) for cross-container runs sharing a mounted volume instead of the host-loopback TCP lease.

Live activation, upstream purpose-specific rights, and cadence/quota gates remain open. See the `26/12/2026` bounded audit in [REAL_DATA_CORE_AUDIT.md](REAL_DATA_CORE_AUDIT.md#bounded-kbs-volume--adjustmentbasis-audit--26122026) for unlocked equity `volume` (`shares`) and `adjustmentBasis` (`total_return_adjusted`).

## Local EOD foundation · 03/11/2026

The new [EOD command](../services/collector/collector/eod_cli.py) and [runner](../services/collector/collector/eod_runner.py) implement the authorized offline foundation on baseline `090b5b6` after PR #44 merged. **Live activation remains pending.** This slice made no provider call or real-data submission, added no dependencies, scheduler, CI job or application flag, and preserves the existing fixture and manual probe commands. It does not complete FR-18 or accept real-data product coverage.

The command requires `--enable-eod` and a canonical `--target-date YYYY-MM-DD` on every invocation. It calls the existing adapter serially for FPT then VNINDEX, with start=end=target date, a fixed 45-second process wait and the adapter's existing terminate/kill cleanup. There are at most two provider calls and no provider retry/fallback. Every provider error stops collection of the remaining symbol, including deny/challenge/quota/rate-limit outcomes. Empty data may continue to the second symbol; it never becomes complete or persisted data. The explicit date is a calendar label, not a verified trading session or final EOD bar.

`--submit` is optional. Endpoint/secret, poll bound (0–60 seconds), opt-in/date and `--delivery-retries` (0 or 1 extra attempt, default 0) are checked before acquiring the overlap lease or invoking the adapter. Both optional numeric flags require `--submit`, even when explicitly zero. Submission uses the existing authenticated transport and restrictions. The runner deep-copies each normalized document, derives its envelope identity once, and passes that explicit ID on every submission; the shared transport deterministically re-derives the same digest/body. No price, provider response, arbitrary provider metadata, secret, endpoint URL or exception text enters the run summary.

Collection states are `collected`, `no_data`, `failed` and `skipped`; delivery states are `not_submitted`, `pending`, `persisted`, `failed` and `unknown`. Only two nonempty collections with terminal `success` receipts produce aggregate `persisted`. Accepted/queued/running remain pending; lost or malformed acknowledgements remain unknown, even if the server may already have persisted data. Partial collection is reported as partial; receipt counts are processed counts, not proof of new rows, freshness or session completeness. CLI exit 0 means `collected` without submission or `persisted` with submission; other outcomes exit 1.

An explicit `--delivery-retries 1` permits one extra delivery attempt only after the shared transport raises its fixed `ValueError("Ingestion request failed")` category. HTTP errors (including 401/403/429), invalid receipts/counts/responses and other error messages stop after one attempt. The recognized category combines network loss with Unicode/JSON decode failures, so the runner cannot distinguish those cases or claim transient-error classification without changing the existing transport contract. A valid terminal failure/success or pending receipt does not trigger another POST. Each transport attempt retains its existing five-second HTTP request bound and optional poll window; this is not a total wall-clock deadline. Recovery never recollects a symbol. The envelope exists only in memory during this process; there is no crash-durable resume. Rerunning this CLI refetches the provider and may create a different collection time/delivery identity. Existing server outbox replay is independent and uses its already accepted payload.

The overlap lease binds an unlistened, noninheritable IPv4 TCP socket at fixed `127.0.0.1:47831`, held through collection and delivery and closed in `finally`/context cleanup. It never listens, connects or enables address reuse; Windows uses `SO_EXCLUSIVEADDRUSE`. Occupied ports/setup errors fail closed before provider execution. There is no CLI/environment port override. This protects cooperating runs sharing the same host network namespace; it is not a distributed lease across hosts/containers or protection against unrelated/adversarial programs. An unrelated service on that port also blocks EOD. Process death lets the OS release the socket; no stale-file deletion is required. Private address injection exists solely for isolated tests.

Offline checks passed: fixture validator; **44 contract tests**; **49 collector tests** (29 existing, 20 new); documentation check/build and diff whitespace. The initial restricted collector run passed 47 of the then-48 tests while the synthetic local HTTP server received zero requests; approved loopback reruns passed, including the final 49-test suite after review narrowed delivery retries. Tests use synthetic rows and mocked collection, including a real local HTTP server that loses its first acknowledgement and verifies byte-identical POST replay, unchanged ID/digest/`collectedAt`, and one collection per symbol. Real Windows bind contention, exception release and killed-process reacquisition passed; the exclusive option is also asserted with a mock. These checks establish local foundation behavior, not cross-platform/distributed correctness or live-source persistence. Original brief SHA-256 remains unchanged. GPT-6 Astra approved the final foundation with no findings on 03/11/2026 after reviewing code and verification evidence, including the narrowed retry correction; the reviewer did not rerun runtime tests. Publication and remote CI remain unverified. Live activation remains pending.

Research and license comparison, including the tagged upstream code/tests inspected before implementation, is recorded in [the EOD audit update](REAL_DATA_CORE_AUDIT.md#local-eod-foundation-implementation--03112026). Applicable source, cadence/quota/calendar/retention and display gates remain pending before any real run. No enabled command was executed for this task.

## Bounded audit update · 02/11/2026

The [FPT/VNINDEX core audit](REAL_DATA_CORE_AUDIT.md) records two owner-authorized serial manual probes for 26–30/10/2026 through installed vnstock 4.0.8/vnai 2.6.2, without submission: each returned five validated candles. This establishes technical access for those samples only. The offline partial-batch/revision/replay verification is now merged in [PR #43](https://github.com/Son2110/Market-Pulse/pull/43), baseline `5c946d3`, after independent Astra review; the coordinator verified passing Application CI and Documentation CI on reviewed branch head `a2296d5` ([PR checks](https://github.com/Son2110/Market-Pulse/pull/43/checks)), not a fresh merge-commit run. No production defect was reproduced. Adjustment, volume semantics, source as-of, calendar and freshness remain open.

**Next step: `LOCAL_IMPLEMENTATION_AUTHORIZED_LIVE_ACTIVATION_PENDING`.** This supersedes the overall `BLOCKED_PENDING_SOURCE_EVIDENCE` gate: the owner authorizes default-off local EOD code and offline tests after PR #44 merges, without waiting for blanket written source permission. Personal Vnstock software use, upstream data rights and third-party distribution are separate; the search found no affirmative KBS grant for the intended access/storage/display, which proves neither permission nor prohibition. The installed summary remains 2026.09; website 2026.11 is **effective 30/11**, not current on 02/11. Cadence/quota/calendar/retention and purpose-specific rights remain unresolved live-activation decisions, not offline coding prerequisites; public display/deployment retains a separate gate. No app/default/flag/dependency changed or provider call made by this correction.

**Next FR-18 foundation:** reuse this CLI, adapter and ingestion path; explicit opt-in/off by default, one explicit target date, FPT → VNINDEX serial, max two provider calls, one attempt/45 seconds per symbol, stop on deny/challenge/quota/rate limit, no fallback. Prevent overlaps; distinguish per-symbol partial/pending/persisted results and terminal receipt success. Bounded recovery resubmits the **same retained envelope** or replays the outbox, never refetches the provider. Implement/check/review serially with synthetic inputs after PR #44 merge; no live provider execution, cron or daemon in the first slice. See the [EOD contract and acceptance plan](REAL_DATA_CORE_AUDIT.md#source-enablement-decision-and-eod-handoff--02112026).

## Current direction · 26/10/2026

The existing FPT/VNINDEX path is the starting point for the next **bounded real-data audit**, not evidence of current production coverage. The 06/10 probes and later dated ingestion/read observations below are historical technical evidence only: they do not establish present access, freshness, session completeness, adjustment/volume semantics, quota stability or purpose-specific rights. No provider call, credential, flag, scheduler or runtime change is authorized by this documentation update. The old Stitch/next-slice wording below is historical; new frontend work follows the existing app design.

Audit FPT and VNINDEX serially before expanding the basket. Record evidence/as-of for access through the exact installed library/upstream, price units and precision, naive time labels versus verified source timestamps, `Asia/Ho_Chi_Minh` session calendar, corporate-action adjustment, volume units/coverage, EOD or delayed cadence, gaps/revisions and freshness/coverage. Keep unsupported values null/unknown; do not infer returns, volume zero, a trading instant or source freshness from successful collection. Explicitly separate automated access, storage, local display, public redisplay, history/backfill and retention/deletion rights in an allow/deny/unknown evidence matrix; software licensing or an HTTP success does not grant upstream rights. Unknown stays closed for that purpose. Optional nonforecast AI processing needs a separate decision only if later requested; forecast/model training/P5 is canceled.

After the audit gates, verify persistence/revision/replay and partial-batch read semantics; then consider daily operation with an approved rate budget, bounded retry/stop rules, last successful collection, freshness/gap reporting and recovery evidence. Only then connect search → detail → overview → watchlist serially to shared stored real data and accept the complete flow with actual observations. See the [current roadmap](ROADMAP.md) for the gates. EOD/delayed data is acceptable when labeled; realtime is not promised. Fixtures remain tests or labeled technical demos only, never a product-completion substitute or read fallback. This document does not enable the existing opt-in reads or change their defaults.

## Dated implementation evidence — historical

**08/10/2026 stored reads:** opt-in `OBSERVED_READS_ENABLED=true` now registers a separate local FPT/VNINDEX history endpoint backed by stored observed assets/latest candles, with required bounded dates. It preserves all OHLC decimal strings, nulls, labels, hashes, collectedAt and source versions; it does not call the adapter or need the ingestion secret. Per-bar collection selection can mix deliveries and retain partial/failed-batch rows, so source as-of/freshness and completeness stay unknown. Existing fixture routes/web remain unchanged. See [read contract and local instructions](LOCAL_DEVELOPMENT.md#optional-stored-observed-history-api). UI work is next, one Stitch-designed page at a time after review; MP-11 is partial and MP-12 remains later. This update does not verify upstream public redisplay or deployment rights.

**07/10/2026:** explicit observed submission now reaches the internal API/outbox/worker and isolated MongoDB revision/latest storage. Public reads and web still use the fixture. The first-slice record below is historical; this slice does not complete MP-11 or verify upstream freshness or deployment rights.

**06/10/2026:** MP-11 is reopened for the owner's chosen Vnstock main flow before MP-12. This first local integration collects only `FPT` and `VNINDEX` daily candles in memory. The normal fixture collector, ingestion API/worker, persisted collections, public reads and web still use their existing fixture boundary. It does not complete MP-11 or verify a deployable live product.

## Manual use

The separate command requires `--enable-vnstock` on every invocation. Install the optional pinned requirements in a dedicated environment, along with the repository's existing `requirements-dev.txt`. Vnstock's official vendor index is `https://vnstocks.com/api/simple`; follow its current installation instructions. The existing `.venv/vnstock-probe` already has Vnstock 4.0.8/vnai 2.6.2; this task did not reinstall or update either package. Fixture CI and Compose do not install or import them.

```powershell
$env:PYTHONPATH = 'services/collector;.'
python -m collector.vnstock_cli --enable-vnstock --symbol FPT --start 2026-09-27 --end 2026-10-06
python -m collector.vnstock_cli --enable-vnstock --symbol VNINDEX --start 2026-09-27 --end 2026-10-06
```

Use the Python executable for the optional environment. This task's existing provider environment lacked jsonschema, so the manual checks used a transient PYTHONPATH to the already installed contract dependency; no package installation was needed. No credentials were supplied. The child sets `VNSTOCK_DISABLE_AGENT_SETUP=1` and `VNSTOCK_TELEMETRY=off` before importing the provider.

`collect(...)` returns the validated v2 document and safe metadata in memory. The CLI prints only status, counts, date bounds, versions, request times, field types and validation result. As of 07/10/2026, explicit `--submit` delivers the normalized v2 payload through the shared authenticated transport and prints only a safe receipt; there is no save or raw-output switch. Do not copy observations into fixtures or commit a provider response.

The explicit path is `vnstock.common.data.Quote(symbol=..., source="KBS").history(...)`, forwarding `interval="1D"`, `to_df=False` and `floating=None`. The installed facade delegates to KBS without source fallback. Tenacity `retry_with(stop_after_attempt(1))` sets one attempt; `RETRY_AFTER_MAX_WAIT=0` prevents Retry-After replay. The provider's block detection and quota checks remain active. A block, challenge, quota or rate limit stops the call; there is no bypass, automatic retry, scheduler or loop across symbols. The exact KBS transport has a 30-second HTTP timeout. A spawned process has a default 45-second wait bound, configurable from 1–60 seconds, with at most four seconds for terminate/kill cleanup. Library stdout/stderr are suppressed; safe error categories replace exception text.
Explicit local submission (use the optional environment's Python executable):

```powershell
$env:INGESTION_ENDPOINT = 'http://127.0.0.1:3001/internal/ingestion/deliveries'
# Load the existing ignored INGESTION_SECRET locally; do not print it.
python -m collector.vnstock_cli --enable-vnstock --symbol FPT --start 2026-09-28 --end 2026-10-07 --submit --poll-seconds 10
```

`--submit` validates endpoint, secret, delivery ID, 0–60 second poll bound, request dates and provider timeout before calling KBS. `--delivery-id` and `--poll-seconds` require submission; `--enable-vnstock` is still mandatory. Default ID is `observed-<RFC8785 payload digest>`; submitting the same envelope replays it safely. A new collection time changes that payload digest. HTTP 202/accepted/queued/running means incomplete; only a polled `success` confirms persistence. Endpoint restrictions, five-second HTTP timeout, bounded receipts and no redirects match the fixture transport. A denied/rate-limited provider call still stops without an automatic retry or cross-symbol loop.

## Observed contract and normalization

[`observed-candles-v2.schema.json`](../packages/schemas/observed-candles-v2.schema.json) is a separate, versioned daily candle subset. Existing fixture v1 stays strict and unchanged. The ingestion endpoint now independently validates and dispatches v1 fixture or v2 observed payloads into isolated storage; public reads remain fixture-only.

- Equity prices are decimal strings in full `VND`; index prices are decimal strings in `index_point`, with currency null. Decimal normalization preserves the numeric precision returned by the library without additional binary arithmetic, DataFrame rounding or equity `/1000` conversion. The installed transport first uses `response.json()` with default float decoding, then KBS `to_df=False` serializes those rows with `json.dumps()`. Original wire precision may already be lost; this adapter cannot guarantee it. Its raw VND denomination follows the official community changelog stating that KBS history was changed from VND to thousand VND for normalized output, combined with the exact installed conversion. Index code explicitly skips the scale conversion. This is implementation/documentation evidence, not an independently reconciled exchange feed.
- Equity `adjustmentBasis` is `total_return_adjusted` (verified against `VCB` stock dividend and `FPT` cash dividend ex-dates in [REAL_DATA_CORE_AUDIT.md](REAL_DATA_CORE_AUDIT.md#bounded-kbs-volume--adjustmentbasis-audit--26122026); rounded to integer VND, retroactive revision possible on future corporate actions). Index uses `not_applicable`. No claim from the separate sponsor `vnstock_data` package is applied to community KBS.
- Raw time strings observed here have `yyyy-MM-dd HH:mm` format without an offset. The exact `providerTimeLabel` is preserved and its calendar date becomes `tradingDate`. `timeProvenance: provider_naive_calendar_label` records that choice. `Asia/Ho_Chi_Minh` identifies the target market calendar; the naive label is never localized into an instant or treated as the session close. `sourceAsOf: null` means the source did not supply a verified exact as-of. `collectedAt` is the actual UTC completion time, independently recorded.
- Dataset mode is `observed`, freshness `unknown`, and session calendar `unverified`. Seven returned dates do not establish session completeness, currentness, delay or future quota stability. Missing dates remain missing.
- Equity `volume` accepts non-negative integer `v` with `volumeUnit: shares` (single `data_day` field; does not separate matched vs put-through; `va` is unused). Missing/`null` `v` stays `volume: null` with `volumeUnit: not_available` (never coerced to `0`); invalid types fail closed. Index volume remains `null` with `volumeUnit: not_available`. No quote, index-summary or price-change records are synthesized.
- Inputs permit only the two symbols and daily interval, with a date range spanning at most 31 days and at most 32 rows. Strict parsing rejects duplicate keys/non-finite constants in the library-returned JSON; bounded Decimal conversion rejects hostile exponents, booleans and invalid values. Upstream duplicate keys may already have been collapsed by the library's `response.json()` decoding, so wire-level duplicate-key detection is unavailable through this path. Validation rejects wrong types, zero/negative/non-finite OHLC, inverted bounds, duplicate/out-of-range dates, asset/unit mismatches, malformed time labels, unknown fields and digest tampering. Empty rows are a valid `no_data` result; a provider exception signalling no data remains a sanitized provider failure, rather than an invented empty success.

`barId` hashes the typed tuple `["KBS", assetId, interval, tradingDate, adjustmentBasis]`; retrieval time does not affect it. `contentDigest` hashes compact sorted-key JSON of all candle fields except `collectedAt`, `barId` and the digest itself. Prices are canonical decimal strings. A refetch preserves identity and content digest; revised values preserve identity and change the content digest. The Node observed persistence path implements this content identity with immutable revisions, independently checked against the Python validator. The separate RFC 8785 `payloadDigest` covers the complete normalized delivery payload, including `collectedAt`, so a later refetch changes the delivery digest while reusing a content revision.

## Bounded runtime evidence

Requested date range was 27/09–06/10/2026. The final two corrected calls used the same adapter and exact installed versions. Only metadata is recorded below; fetched documents were discarded after in-memory validation.

| Symbol | Validated candles | Returned calendar dates | Request UTC start → finish | Duration |
|---|---:|---|---|---:|
| FPT | 7 | 28/09–06/10/2026 | 2026-10-06T13:15:13.399387Z → 13:15:13.942646Z | 0.543 s |
| VNINDEX | 7 | 28/09–06/10/2026 | 2026-10-06T13:17:17.858108Z → 13:17:18.285958Z | 0.428 s |

In the library-returned JSON, FPT OHLC and `v` were integers; `t` was a string; `va` was integer/null. VNINDEX OHLC mixed JSON numbers and numeric strings, and `v` mixed integers/strings. Fractional numbers in that returned JSON were decoded as Decimal; these type checks do not inspect the original wire response. Both normalized envelopes passed schema, OHLC bounds, date bounds, uniqueness, units, provenance and digest checks. Both preserve unknown freshness/as-of and null volume.

Earlier attempts are diagnostic evidence: the first FPT call under restricted networking failed with `provider_transport_error`; a scoped network call reached KBS. An initial VNINDEX and a diagnostic FPT call returned rows but failed the initial parser's seconds-precision assumption. The diagnostic FPT call at 07:15:56.709784Z–07:15:57.227314Z returned seven rows in 0.518 s and established the minute-label format. The parser was corrected and each symbol was called once more with explicit coordinator authorization. No deny/challenge/rate limit was observed or retried. These local attempts establish technical integration for two samples only; they do not repeat the earlier 11-symbol coverage check or verify public redisplay rights.

## Checks and next serial slice

Run the existing offline fixture validator and both Python test suites:

```sh
python scripts/validate_market_data.py
python -m unittest discover -s tests -v
python -m unittest discover -s services/collector/tests -v
python scripts/check_docs.py
python scripts/build_docs.py
git diff --check
```

Tests use independently authored synthetic rows and a fake library facade, including one-call forwarding, preservation of library-returned numeric precision, malformed data, hostile decimals, duplicate keys in returned JSON, identity/refetch/revision, timeout cleanup, safe metadata and opt-in. They do not establish wire-level precision or duplicate-key guarantees. The default fixture path is checked with network access prohibited and no `vnstock` module imported. Live calls stay outside CI.

Local checks passed on 06/10/2026: fixture validator; 27 contract tests (24 existing v1 plus three v2); 25 collector tests (six existing plus 19 adapter tests); 92 local documentation targets; documentation portal build with 19 documents; and diff whitespace check. The original project brief retains SHA-256 `21E98449A2A0BAA9B716F6720863A9902EBF605700D9B5229181C9121B2847F8`. No Node files changed, so the Node runtime suite was not rerun for this Python/docs slice. Independent coordinator review and remote CI are separate from these worker checks.

**Observed ingestion slice · 07/10/2026:** the shared API/outbox/BullMQ worker now supports strict v2 delivery with separate observed assets, immutable content revisions and a latest projection ordered by exact UTC collection time/digest. Refetch time changes delivery identity without creating a content revision; A→B→A selects the last retrieval while retaining two revisions. [The ingestion handoff](INGESTION.md) records storage, concurrency, partial-batch/replay and audit semantics. Fixture identities/data remain separate. Public reads and web remain fixture-only; the next serial work is stored public reads, then one Stitch-designed page at a time. MP-12 stays later. Independent coordinator review and branch push evidence are separate from worker checks.

Coordinator QA on 07/10/2026 submitted FPT and VNINDEX for 2026-09-28 through 2026-10-07: each returned eight candles and success counts 1/8. MongoDB retained 2 observed assets, 16 revisions and 16 latest rows; fixture 11/44 totals and the public three-candle FPT fixture response were preserved. The first FPT submission encountered a transient Docker engine shutdown; restarting the stack and a bounded manual retry succeeded. No prices/provider payload were printed or committed, and this slice made no further provider calls. Full verification details and the existing development dependency advisory are in [the ingestion evidence](INGESTION.md).

Software licensing does not establish upstream public display, redistribution or deployment rights. Those remain unresolved deployment limitations, along with freshness, adjustment semantics and calendar verification. Unknown adjustment/as-of are represented honestly for this authorized local integration; they do not erase the working adapter. MarketPulse remains an information/research product and gives no investment advice.

Primary evidence: [community changelog, KBS unit changes on 01/02 and 07/03/2026](https://vnstocks.com/docs/tai-lieu/lich-su-phien-ban), [official Vnstock normalization explanation](https://vnstocks.com/blog/chuan-hoa-du-lieu-chung-khoan-python-vibe-coding), [community market data](https://vnstocks.com/docs/vnstock/du-lieu-thi-truong-market-data), [software license and separate upstream rights](https://vnstocks.com/onboard/giay-phep-su-dung). Local package code inspected: `vnstock/common/data.py`, `vnstock/api/quote.py`, `vnstock/ui/market.py`, `vnstock/explorer/kbs/quote.py`, `vnstock/core/utils/client.py`, and vnai quota wrappers, versions 4.0.8/2.6.2.
