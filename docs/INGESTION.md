# MP-10 — fixture ingestion and replay

**Candidate A4 v1.1 · 22/10/2026:** [reference](MarketPulse_A4_Architecture_Requirements.md), [current report](A4_IMPLEMENTATION_REPORT.md).
API tolerates cold Redis loss after Mongo/init, starting Redis clients only after
required initialization. HTTP enqueue retains at most 4 raw
operations through timeout/settlement, with abort checkpoints and producer backlog 256,
offline queue disabled. Contracts/IDs/attempts remain unchanged. Dated Anti evidence
below belongs to the previous candidate, not verification of this working tree.


**A4 dependency health and recovery · 21/10/2026:** on branch `ci/dependency-health-recovery`
(baseline `eb3a6b2`, PR #38), ingestion acceptance and worker recovery are hardened
against post-startup Redis and MongoDB outages without changing any wire contract,
digest, delivery ID, BullMQ job name/ID, or collection schema. `GET /health/ready/ingestion`
reports `200 {"status":"ready"}` only when `INGESTION_SECRET` is configured,
`IngestionStore` is initialized, and the live bounded MongoDB check succeeds (`503`
otherwise, independent of Redis). During a post-startup Redis outage, the API stays
alive on the same PID, durably records accepted deliveries in `ingestion_deliveries`
(`w:1,j:true`) before returning `202 Accepted`, bounds queue enqueue to `1500` ms with
`disableOfflineQueue: true`, and leaves deferred receipts in the MongoDB outbox. When
Redis returns on the same API and worker PIDs, the producer and worker reconnect with
bounded backoff (`100ms..1000ms`) and `createReconciliationCoordinator` (non-overlapping,
bounded timeout) reconciles deferred `fixture-market`, `observed-candle`, and
`synthetic-gold` deliveries to `success` within `MAX_ATTEMPTS = 3`, preserving A3
`invalid_contract` isolation and canonical/revision/projection ordering. During a
MongoDB outage, delivery submission fails closed with `503` before any `202` response
and recovers automatically on the same PID once MongoDB returns. See
[A4_IMPLEMENTATION_REPORT.md](A4_IMPLEMENTATION_REPORT.md) and
[LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md#health-capability-readiness-and-dependency-recovery-a4--21102026).

**P1.4 stored synthetic gold reads · 16/10/2026:** P1.3A is merged in PR #34.
The opt-in latest/history API reads its stored projections with strict series,
date and pagination bounds, exact decimal presentation and selected-row integrity
checks. Reads do not initialize ingestion or need its secret. Latest and history
may diverge during partial writes; no read repair or fallback occurs. Page/count
share one aggregation facet, without a cross-collection transaction or snapshot
isolation guarantee. See [the complete local contract](LOCAL_DEVELOPMENT.md#optional-stored-synthetic-gold-read-api).
All data remains synthetic, with freshness/completeness unknown. Earlier dated
P1.3A pending/read-future statements below describe their historical state.
No ingestion/provider behavior, schema, worker or web page changes in P1.4.

**P1.3A gold ingestion/storage · 16/10/2026:** the existing authenticated delivery,
durable outbox and worker accept the closed synthetic gold envelope alongside the
stock fixture and observed candle contracts. Gold remains `schemaVersion: "1.0.0"`;
the presence of `observations` selects strict gold validation, with no fallback to
stock validation. Mixed envelopes fail before any receipt is inserted. This slice
adds storage only; gold provider collection, public reads and UI remain future work.
All gold data retains `fixture / unknown`, VND/lượng and `Asia/Ho_Chi_Minh` labels.

**MP-12 / FR-18 collection status · 13/10/2026:** the first MP-12 slice adds the API-only stored `collection-status` read behind the existing default-off observed-read flag. It summarizes delivery states referenced by the same validated per-bar latest selection as history, with candle counts and original collection-time bounds. Receipt status is read-time evidence of local ingestion, not provider health, market freshness, a coherent batch or complete session coverage. Missing or incompatible receipts are unknown. No provider call, UI, cache, scheduler or retry-policy change is introduced. MP-12 and original FR-18 remain partial; upstream redisplay/deployment rights remain unresolved. See [the local collection-status contract](LOCAL_DEVELOPMENT.md#optional-stored-observed-collection-status-api). Earlier dated statements that MP-12 has not begun describe their historical state.

**Stored read slice · 08/10/2026:** `GET /api/observed/assets/:symbol/history` is available only with strict `OBSERVED_READS_ENABLED=true` (default false). It reads isolated stored assets/latest candles without a submission secret or provider call. Required inclusive dates span at most 31 days; FPT/VNINDEX return exact decimal strings/nulls/provenance in a separate read response. Query work is bounded and corrupt selected rows fail closed with sanitized 503. Per-bar collection ordering does not verify chronology/freshness; different deliveries and partial/failed-batch rows may be mixed, and completeness remains unknown. Existing fixture routes and web stay unchanged. See [the complete local read contract](LOCAL_DEVELOPMENT.md#optional-stored-observed-history-api). This does not complete MP-11, begin MP-12 or resolve upstream redisplay/deployment rights.

**MP-11 update · 07/10/2026:** the authenticated delivery/outbox/worker now dispatches the strict fixture v1 or separate observed v2 contract. Observed FPT/VNINDEX candles use isolated ordinary MongoDB collections with immutable content revisions and a rebuildable latest projection. Public reads and web still use the packaged fixture; stored public reads and serial Stitch integration follow review of this slice. MP-12 cache/retry remains later. This is local ingestion evidence, not verified upstream freshness or deployment permission.

This FR-18 slice persists the contract-v1 synthetic fixture through Python collector → authenticated internal API → BullMQ → separate Node worker → ordinary MongoDB collections. Original FR-18 remains partial; live sources remain **NOT VERIFIED**. Final independent GPT-6 Astra review approved branch push on 05/10/2026. Update on **06/10/2026:** user-managed PR #19 is merged in `main` at `b996e3e3e70ffbacf13fb8d319a182303d05dfc9`, both main CI runs passed, and the scoped fixture GATE-3 passed; see [the gate record](GATE_3_REVIEW.md). Public search/history and the web continue to read the packaged fixture; persisted ingestion does not migrate those reads.

## Delivery boundary

`POST /internal/ingestion/deliveries` accepts exactly `deliveryId`, `payloadDigest` and `payload`. `GET /internal/ingestion/deliveries/:id` returns only delivery ID/digest, status, provider, attempts, confirmed counts, server timestamps and a safe error code. Both require `Authorization: Bearer <INGESTION_SECRET>`, checked before parsing. Account session tokens do not authorize ingestion. The secret is 64 hexadecimal characters representing 32 random bytes. Empty/missing configuration disables the internal routes with 503 while the existing API remains usable; malformed nonempty configuration fails startup.

The payload passes the full JSON Schema and independent Node cross-record checks. The fixture v1 branch supports exactly the existing fixture inventory (11 assets, 33 candles, 10 quotes, one index observation), synthetic provider/label, unknown freshness and unverified calendar. Limits: 1 MiB for the whole HTTP body, 32 assets, 1,000 records per observation group, depth 32, and delivery IDs of 1–100 ASCII letters/digits/underscore/hyphen. Unknown fields, duplicate JSON keys, invalid UTF-8, lone surrogates, non-finite numbers and integral numeric values outside ±9,007,199,254,740,991 are rejected. Only JSON with optional UTF-8 charset and identity content encoding is accepted. Dates reject year zero; timestamp comparison matches Python datetime precision by truncating fractional seconds beyond six places. Stored timestamps are preserved.

`payloadDigest` is lowercase SHA-256 of RFC 8785 canonical JSON: keys sort by UTF-16, array order is retained, ECMAScript serialization makes `1` and `1.0` equivalent. Python uses pinned `rfc8785==0.1.4`; Node uses a small recursive serializer with native JSON primitives. A shared 41-case negative corpus checks both validators; golden tests compare fixture and numeric/Unicode representations across languages.

An acknowledged raw insert (`w:1,j:true`) precedes HTTP 202. Same ID/digest returns its existing receipt; same ID with changed content returns 409 without replacement. 202 means durably accepted, and its receipt may already be queued/running/success/failure. Enqueue has a 1.5-second response bound; failure leaves an accepted receipt for reconciliation. MongoDB write failure returns 503. Polling success, rather than 202 alone, proves completion.

For an existing terminal `failure / invalid_contract`, same-ID/digest replay ignores only stored `family` metadata when validating the receipt. The stored payload, digest, provider, schema version and dataset must still agree. It returns the original failure receipt without rewriting metadata or enqueueing work. Active deliveries, successes, other failures and queue/worker dispatch retain strict family validation.

## Storage and recovery

| Collection | Unique identity | Stored content and access |
|---|---|---|
| `ingestion_deliveries` | Built-in `_id = deliveryId` | Bounded full parsed payload/digest, dataset/provider/schema, server received/updated/started/finished times, status, attempts, confirmed counts, bounded safe error code. `{status:1,updatedAt:1}` serves nonterminal reconciliation. |
| `canonical_assets` | Built-in `_id = assetId` | Full immutable asset, dataset labels, content digest and first delivery ID. |
| `canonical_observations` | Built-in `_id = SHA-256(typed identity tuple)` | Full immutable record, labels/digest/first delivery ID and readable kind/asset/provider/date (plus candle interval/adjustment basis). |

Candle identity is `["candle", assetId, provider, interval, tradingDate, adjustmentBasis]`; quote/index identities are `[kind, assetId, provider, tradingDate]`. Row digests include the record and dataset labels, including fixture `ingestedAt`. `serverReceivedAt` is the separate server receipt time. Atomic insertion and duplicate-key digest confirmation enforce uniqueness concurrently. Same identity/content is a no-op; changed content fails permanently with `canonical_identity_conflict`, preserving the row. Strict MongoDB validators initialize before consumption. No TTL index or unbounded history array is used on raw/canonical data.

Each document write is atomic; a delivery **is not batch-atomic** on standalone local MongoDB. Valid rows written before conflict/interruption remain. Receipt counts mean records confirmed in the latest attempt (inserted or identical already present), not newly inserted totals; progress may restart during replay. Fixture success requires confirmation of all 11 assets and 44 observations. Observed success confirms its one asset and every returned candle, including zero candles for no-data.

Raw nonterminal documents form a durable outbox. The worker scans up to 100 oldest nonterminal deliveries on startup and every five seconds. Jobs contain only ID/digest and use a deterministic hash ID without colons. Waiting/active/delayed jobs remain; missing jobs are recreated within the three-attempt budget, completed queue jobs for nonterminal raw receipts are replaced, and failed history becomes terminal failure. MongoDB success/failure takes precedence after queue removal or a crash before queue completion. Permanent failure/exhaustion is never automatically requeued. Processor progress/terminal updates are fenced by attempt. Retry backoff is exponential from 250 ms; stalled recovery handles killed workers. Queue history is bounded to 1,000 entries, success age one day and failure age seven days (BullMQ removal is lazy). Queue deduplication ends after removal, so MongoDB is the durable authority.

BullMQ 6.3.11 uses the node-redis adapter and separate reconnecting worker connections; API health Redis stays separate. Worker readiness requires initialized collections, a running worker, connected clients, MongoDB ping and recent successful reconciliation. Its loopback port 3002 health listener has no published Compose port. SIGTERM stops reconciliation/new consumption, closes active work and clients, and has a five-second process fallback. Logs contain delivery/provider/status/attempt/duration/counts or safe error codes; no payloads, raw exceptions, secrets, headers or connection URLs.

When an ingestion secret is configured, API readiness also requires successful ingestion collection initialization. Initialization failure logs a safe event and exits nonzero through the existing shutdown path, allowing Compose's bounded `on-failure:5` restart policy to retry startup. A persistent database/schema problem still needs repair after the restart budget is exhausted; restart the API after correcting it. With no secret, ingestion initialization is skipped, internal routes stay 503, and the public API can become ready.

## Observed v2 storage and ordering

Gold is selected first by its exclusive observation envelope; otherwise the exact version selects fixture v1 or observed v2. None of these schemas is relaxed to accept another family. Observed requests contain one registered equity or index asset from [`packages/schemas/symbol-registry-v1.json`](../packages/schemas/symbol-registry-v1.json) (34 symbols by default: 30 VN30 `HOSE` equities, `BSR` (`HOSE`), `SHS`/`PVS` (`HNX`), and `VNINDEX` (`INDEX`)) and at most 32 daily candles across a range of 0–31 days. Both validators check OHLC bounds, canonical decimal strings (no exponent, leading zero or trailing fractional zero), asset/unit/provenance consistency against the symbol registry profile, ordered unique dates and identity/content hashes. `collectedAt` accepts at most six fractional digits, rejects invalid dates/offsets and UTC normalization outside years 0001–9999, and preserves its original representation.

| Collection | Unique identity | Stored content |
|---|---|---|
| `observed_assets` | `_id = assetId` | Immutable observed asset, asset-only digest, v2 schema/dataset labels and first delivery ID; separate from fixture assets. |
| `observed_candle_revisions` | `_id = SHA-256([barId, contentDigest])`; unique `{barId:1,contentDigest:1}` | Full normalized candle content excluding `collectedAt`, `barId` and `contentDigest`; these identities, schema/dataset and first delivery ID are stored alongside it. |
| `observed_candles_latest` | `_id = barId`; `{record.assetId:1,record.tradingDate:1}` supports daily history | Complete candle with original `collectedAt`, normalized exact UTC microsecond `collectedOrder`, schema/dataset and selected delivery ID. |

Accepted retrievals retain their complete normalized payload in `ingestion_deliveries`; this is the collector's normalized document, not a claim that provider wire bytes were captured. RFC 8785 payload hashing includes retrieval time. Default Python delivery ID is `observed-<payloadDigest>`, so a later refetch creates a new delivery while reusing its existing content revision. A changed content digest creates another revision. A→B→A selects A again when its retrieval is latest, retaining two revisions.

The latest row is the maximum tuple `(collectedAt UTC instant, contentDigest lexical order)`. Offset-equivalent instants compare equally, all six fractional digits survive, and equal-time different content has a deterministic winner. This represents collection ordering only; it does not verify provider chronology, correction precedence or market freshness. For identical time/content, the already selected complete row and delivery reference remain; either equivalent retrieval is valid audit evidence. No source as-of is inferred from the provider's naive calendar label.

The worker confirms the immutable revision before an atomic conditional projection update, including when the revision already exists. Concurrent inserts handle the first-row race; late writes cannot regress the tuple. There is no multi-document transaction: interruption after a revision may leave the projection missing or older until replay repairs it. Success occurs only after all rows are confirmed; exhausted failures can retain earlier rows, and receipt counts describe processed records, not new revisions. Test-only worker hooks cover the inter-write boundary without adding HTTP or production environment fault switches. Strict validators enforce bounded shapes on all three new collections. No TTL, automatic pruning, unbounded revision array, replica set or time-series collection is introduced; retention remains a manual future policy, so local raw/revision totals can grow.

## Synthetic gold storage and ordering

The [gold schema](../packages/schemas/gold-quotes-v1.schema.json) accepts 1–500
observations. Node independently matches Python's structural, exact decimal,
conversion, spread/null-side, quality, identity and calendar checks. Decimal
arithmetic uses an isolated 300-digit context for bounded 128-character strings;
timestamps must be canonical UTC with exactly six fractional digits, within years
0001–9999, including the UTC+7 reference-date bound. Brand SJC/PNJ identifies the
product; provider/provenance remain `marketpulse-fixture`. Timestamp/region quality
flags describe the fixture and establish no upstream verification or freshness.
Region boundaries reject an explicit shared whitespace set: Unicode White_Space,
U+001C–U+001F and U+FEFF. This avoids Python/JavaScript differences in `\s`;
interior spaces remain allowed, and CR/LF remain forbidden anywhere in a region.

| Collection | Unique identity | Stored content |
|---|---|---|
| `gold_assets` | `_id = assetId` | Immutable series definition (`assetId`, provider, brand, product, purity, applied region), asset digest, dataset/schema and first delivery ID. Requested region does not define a series. |
| `gold_quote_revisions` | `_id = SHA-256([snapshotId, contentDigest])`; unique `{snapshotId:1,contentDigest:1}` | Complete first accepted observation, including its original `time.collectedAt`, provenance/quality flags, dataset/schema and first delivery ID. |
| `gold_quote_snapshots` | `_id = snapshotId`; `{assetId:1,"record.time.referenceDate":1}` supports future bounded history | Complete winning observation, selected delivery ID, dataset/schema and exact ordering fields. |
| `gold_quotes_latest` | `_id = assetId` | Complete selected observation and delivery ID, with the same metadata and ordering fields as snapshots. |

Snapshot winners maximize `(collectedOrder, contentDigest)`. Latest winners maximize
`(sourceVerified, sourceOrder, collectedOrder, contentDigest)`: verified source
timestamps outrank unknown ones, then verified quotes order by source time before
collection time; unknown quotes order by collection time. Strings preserve all six
UTC fractional digits. A quote with an older source time arriving late can advance
its snapshot while leaving the asset latest unchanged. Unknown refetches retain
separate collection-based snapshot IDs. Equal tuples preserve the entire selected
document, including its delivery reference.

Every observation confirms its immutable revision, then attempts both atomic
projections, even for a reused revision. A→B→A within a snapshot retains two
revisions, preserves the first A row/time and advances both projections to the
later A retrieval. Identity-only upserts evaluate ordering inside `$replaceWith` /
`$cond`; a first-upsert E11000 race retries the same pipeline without upsert.
Strict MongoDB validators resolve nested contract references and translate the
product/brand condition into supported schema alternatives. Prices remain strings.

Receipt `counts.assets` confirms distinct asset IDs in the delivery;
`counts.observations` confirms observations whose revision and both projection
attempts completed, including repeated snapshot/content rows. These are processed
counts, not newly inserted revisions or candle counts. The committed fixture
confirms three assets and eleven observations. Gold uses the existing retry budget
and reconciliation; no new retry policy or secret is introduced. Writes remain
individually atomic, with no batch transaction: a crash after revision or snapshot
can temporarily leave projections behind until replay; exhausted delivery failure
can retain partial rows. Raw deliveries/revisions have no automatic retention or
pruning policy and can grow locally.

Local verification on 16/10/2026 passed 177 Node unit tests, 36 real MongoDB/Redis
integration tests (nine gold), 44 Python contract tests (17 gold), 29 collector
tests, both fixture validators, lint/typecheck/build and documentation checks.
A shared 138-case mutation corpus runs in Node and Python. Gold integration uses
real authenticated HTTP, isolated random databases/queues, concurrent first writes,
full-document replay comparisons and killed worker processes after revision,
snapshot and terminal success. Independent review and remote CI are separate
acceptance steps; this is local synthetic evidence only.

Independent GPT-6 Astra review on 16/10 confirmed all nine gold storage integration
tests and found a region-whitespace parity issue: Python and JavaScript disagreed
on U+0085 and U+FEFF at string boundaries. The shared schema now spells out the
boundary set, with eight resealed leading/trailing mutations for `region` and
`requestedRegion` added to the corpus. Focused gold tests pass after the fix;
reviewer recheck and remote CI remain pending. The full-suite counts above record
the earlier worker verification, separate from the focused correction checks.

## Local commands

Generate a secret with the command in `.env.example` and save it only in ignored `.env`. Compose passes it to API/collector; the worker does not need it. Preserve existing ports and volumes.

```powershell
docker compose up --build --detach --wait
docker compose --profile collector run --rm collector
docker compose --profile collector run --rm collector fixtures/market/mp-02-synthetic.json --submit --poll-seconds 10
docker compose --profile collector run --rm collector fixtures/market/mp-02-synthetic.json --submit --poll-seconds 10
docker compose logs --tail=100 api worker
```

Default collector behavior remains offline validation/summary. Explicit `--submit` reads `INGESTION_ENDPOINT` and `INGESTION_SECRET`; `--delivery-id` selects a bounded ID, otherwise `fixture-<digest>` is deterministic. Polling is bounded to 0–60 seconds, each HTTP operation to five seconds, responses to 64 KiB. Redirects and URL credentials/query/fragment are rejected. Remote endpoints require HTTPS; HTTP is limited to `127.0.0.1`, `localhost`, `::1` and Compose `api`. Accepted/queued output is incomplete; failure exits nonzero. No live provider is contacted.

For recovery, restart only the worker (`docker compose restart worker`) and poll the same delivery. Re-submit the same file/ID after a lost response. Fixture identities remain immutable; observed revision/refetch handling is described below. There is no arbitrary retry admin API. Do not delete volumes to replay. Host tests require the actual `MONGODB_URL`/`REDIS_URL`; Node does not automatically load `.env`.

## Verification and limits

**A4 dependency health and recovery verification · 21/10/2026:** local verification on
`ci/dependency-health-recovery` passed lint, typecheck, build, 194 Node unit tests
(including 7 unit tests in `dependency-lifecycle.test.ts` covering multi-cycle timeout
slot/mutex retention, nested probes, late resolve/reject immunity, and worker producer
`disableOfflineQueue: true`), 51 real MongoDB/Redis integration tests (including 7
isolated container outage/recovery tests in `dependency-recovery.integration.test.ts`
using `compose.a4-test.yaml` and the real Vite `/api` proxy), 44 Python contract tests,
29 collector tests, both fixture validators, isolated Compose build/smoke/collector/replay,
4 E2E harness tests, and 2 Playwright desktop/mobile journeys with zero skipped tests.
The real-process recovery suite proves same-PID survival and recovery across Redis
stop/start, MongoDB stop/start, deferred outbox reconciliation for all three families
(`fixture-market`, `observed-candle`, `synthetic-gold`) including gold `A -> B -> A`
projection convergence, digest conflict (`409 delivery_identity_conflict`), malformed-family
`invalid_contract` isolation, pre-exhausted `attempts_exhausted` and runtime 3-attempt
`persistence_unavailable` exhaustion, settlement-held probe/reconcile bounds, and
bounded `SIGTERM`/`SIGINT` shutdown during startup retry and dependency outage. See
[A4_IMPLEMENTATION_REPORT.md](A4_IMPLEMENTATION_REPORT.md).

**Collection-status verification · 13/10/2026:** lint, API/web typecheck, 165 Node unit tests, 27 real MongoDB/Redis integration tests, API/web build, fixture validation, 27 Python contract tests, 29 collector tests, 112 local documentation targets and the 19-document portal build passed; no required tests skipped. New coverage checks both symbols, every delivery state, repeated references counted per candle, absent/unusable/incompatible receipts, 32 distinct receipt references, latest failed retrieval displacing older success, exact UTC microseconds/original offsets, empty ranges, corrupted selected asset/candle rejection, sanitized failures and unchanged history projection. Actual API startup verifies absent/false/true registration with no ingestion secret. Tests use isolated disposable databases and make no provider calls. An initial new test exceeded MongoDB's database-name limit and leaked its connection after failed cleanup; the prefix was shortened and cleanup now closes in `finally`, after which focused and full integration passed. Windows loopback/build/Docker checks needed accepted scoped escalation; existing environment, ports and volumes were preserved. The original requirements SHA-256 remains `21E98449A2A0BAA9B716F6720863A9902EBF605700D9B5229181C9121B2847F8`. This is worker verification; independent review evidence is recorded below, and remote CI remains pending.

Independent GPT-6 Astra review on **13/10/2026** approved all ten task files with no actionable findings. The reviewer independently passed ten focused tests, checked the diff and original-document hash, and verified the worker integration log showing 27 passing tests; it did not rerun the full worker suites. Remote CI remains pending; pull request creation and merge remain user-managed.

**Stored read verification · 08/10/2026:** lint, API/web typecheck, 138 Node unit tests, 25 real MongoDB/Redis integration tests, API/web build, fixture validation, 27 Python contract tests, 29 collector tests, 97 local documentation targets and the 19-document portal build passed; no required tests skipped. The new five unit/two integration checks cover strict configuration/query input, exact decimal precision/null/source/time preservation, public-field projection, stored consistency/order/hash failures, latest revision/refetch selection, inclusive dates/gaps/no-data/missing assets, partial-failure rows, database disconnection and exact existing fixture envelopes. Actual API child processes verify absent/false/true registration and enabled reads with no ingestion secret; an isolated ingestion view proves startup does not initialize ingestion in that mode. Tests create and remove only unique test databases, and make no provider calls. A first child-startup check exceeded its eight-second test wait; the bounded test wait was increased to twelve seconds and the focused plus full suites passed. Required Windows localhost/build checks ran with accepted scoped escalation. The original requirements retain SHA-256 `21E98449A2A0BAA9B716F6720863A9902EBF605700D9B5229181C9121B2847F8`.

Coordinator Docker QA on **08/10/2026** rebuilt API/worker/web and confirmed all five services healthy. With the read flag temporarily enabled, both stored-history requests through web port 5173 for `2026-09-28`–`2026-10-07` returned HTTP 200 and eight previously stored candles each. Checks confirmed string prices, null volume/source as-of, KBS/version provenance, unknown completeness, no-store, VND or index-point units and no internal fields. The original public FPT route retained its exact three-candle fixture response. After restoring the flag to false without editing `.env`, the observed route returned 404 and the fixture route still returned three candles. QA made no provider calls, changed no market records and printed/committed no observations or prices. Independent review, commit/push and remote CI remain separate from this worker/coordinator runtime evidence; upstream freshness/redisplay rights, UI migration and MP-12 remain open. The existing `source-map-js` development dependency advisory is unchanged and belongs to a separate follow-up.

Final independent GPT-6 Astra review approved the complete stored-read diff on **08/10/2026**, with no actionable findings. The reviewer independently inspected production code, tests, configuration, Compose and documentation, including public projection, query bounds, stored validation and fixture isolation. It did not rerun the test suites or Docker QA; those runtime checks belong to the worker/coordinator evidence above. Commit/push and remote CI remain separate; the user retains pull request creation and merge.

**Observed slice verification · 07/10/2026:** worker checks passed lint, API/web typecheck, 133 Node unit tests, 23 real MongoDB/Redis integration tests, API/web build, fixture validation, 27 Python contract tests, 29 collector tests, 93 local documentation targets, the 19-document portal build and diff whitespace check. The shared observed corpus has 49 cases plus equity/index baselines and covers canonical decimals (including trailing LF/CRLF rejection), bounds/provenance, empty/duplicate data, invalid version/mode, exact microseconds, offsets, precision overflow and UTC calendar overflow. New integration checks assert complete latest content across concurrent replay, refetch, A→B→A, out-of-order/equal-time writes, fixture isolation, exhausted partial batches and actual killed-worker recovery at revision→projection, projection→terminal and success→queue completion. Windows sandbox localhost/filesystem restrictions required accepted escalation for unit/integration/build execution. These checks are worker evidence; independent Astra review, branch push and remote CI remain separate.

Coordinator live QA on **07/10/2026** rebuilt the stack and confirmed five healthy services. Explicit FPT and VNINDEX submissions for `2026-09-28` through `2026-10-07` each returned eight candles and terminal success with counts 1 asset/8 observations. FPT request bounds were `13:12:45.890493Z`–`13:12:46.484758Z`; VNINDEX bounds were `13:13:14.469538Z`–`13:13:14.958625Z`. Direct MongoDB checks found 2 observed assets, 16 immutable revisions and 16 latest rows; fixture totals remained 11 assets/44 observations. Public FPT history through web port 5173 returned HTTP 200 with three fixture candles and explicit fixture metadata. An initial submission failed during a transient Docker engine shutdown; after restarting the preserved stack, a bounded manual retry succeeded. No provider payload or prices were printed or committed. No further provider calls are required by this slice.

The coordinator also recorded an existing development dependency advisory for `source-map-js` 1.2.1 through PostCSS/Vite (`GHSA-68fv-2mgg-jv7q`). Dependency changes are outside this ingestion slice and require a separate follow-up; this is not a claim that the dependency audit is clean. At the time of this ingestion evidence, unknown adjustment/source as-of/freshness, upstream redisplay/deployment rights, public observed reads, UI migration and MP-12 remained open; the dated stored-read update above records the next slice.

Independent GPT-6 Astra review approved this observed ingestion slice on **07/10/2026**, with no remaining actionable code findings. Its P2 finding identified Python acceptance of OHLC decimals with trailing line terminators that Node rejected. The fix enforces full-string canonical decimals in Python and the shared schema; recomputed-digest LF/CRLF cases were added to the shared corpus. The reviewer independently reproduced rejection after the fix. Review covered contract/transport, immutable revisions, atomic latest ordering, recovery/tests and documentation; it did not rerun the full suite. Worker reruns of both Python suites, Node observed contract tests, lint/typecheck and the real MongoDB HTTP ingestion test passed after the fix, satisfying the review's targeted runtime condition. The coordinator owns commit/push evidence; the user retains PR creation and merge.

Local checks passed: 131 unit tests, 17 real MongoDB/Redis integration tests (eight new ingestion scenarios), including Python HTTP submission and cross-language digest parity. Tests use unique databases/queues and remove only their own data; the API startup child opens the fixed-name producer but submits no jobs and removes no queue history. Child-process harnesses kill workers after their 12th confirmed write and after MongoDB success before queue completion, with no HTTP flags or production environment fault backdoors. The real API startup test uses an isolated MongoDB view to force ingestion initialization failure and confirms exit code 1, readiness after repair/relaunch, and public readiness/internal 503 with the secret absent. Coverage also includes concurrent same-ID submissions, distinct-ID replay, changed delivery 409, immutable canonical conflict, enqueue outage after durable acceptance, partial-write retry/exhaustion, history removal, completed/failed/missing reconciliation and stale-attempt fencing.

Coordinator Docker QA built API/worker/collector and observed five healthy services. Two fixture submissions returned the same successful ID/digest; MongoDB held one raw delivery, 11 assets and 44 observations (33 candle / 10 quote / one index). Unauthorized malformed JSON returned 401 before parsing; public FPT close remained 102500 with fixture/unknown labels. With only the worker stopped, a distinct QA delivery returned queued/counts zero; restarting the worker recovered success/counts 11/44. Two raw receipts were retained deliberately, while canonical totals stayed 11/44. After the API startup fix, the coordinator rebuilt API/worker/web, confirmed all five services healthy and replayed the fixture collector successfully with counts 11/44.

Final independent GPT-6 Astra review on **05/10/2026** approved branch push with no remaining actionable findings. The P2 ingestion initialization recovery finding was corrected and covered by the real API startup regression above. The reviewer inspected production code, collector, tests, CI, Compose and documentation and passed the diff check; it did not rerun tests. Runtime evidence belongs to the worker/coordinator. The merge/CI/gate update above supersedes the pending status recorded at that time. [Application CI](https://github.com/Son2110/Market-Pulse/actions/runs/37275919994) on the merged baseline passed 131 unit, 17 integration, 24 Python contract and six collector tests, including collector submit/replay and durable-count assertions; [Documentation CI](https://github.com/Son2110/Market-Pulse/actions/runs/37275920075) also passed. GATE-3 rebuilt the five-service stack and checked the public core flows; it did not repeat collector replay or crash tests locally.

CI registers an ephemeral secret with GitHub Actions masking before saving it to the runner environment, runs collector submit/replay and asserts durable counts/status in addition to offline validation and the integration suite. Time-series projection, public-read migration, live providers, cache, scheduling, admin UI, production operation and deployment remain deferred. Fixture freshness is unknown, session dates remain unverified; the product does not provide investment advice.

Primary references: [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785), [BullMQ connections](https://docs.bullmq.io/guide/connections), [job IDs](https://docs.bullmq.io/guide/jobs/job-ids), [stalled jobs](https://docs.bullmq.io/guide/workers/stalled-jobs), [MongoDB atomicity](https://www.mongodb.com/docs/manual/core/write-operations-atomicity/), [time-series limitations](https://www.mongodb.com/docs/manual/core/timeseries/timeseries-limitations/).
