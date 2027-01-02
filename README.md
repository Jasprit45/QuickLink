# URL Shortener

A full-stack URL shortener with React, Vite, Express, PostgreSQL, and analytics.

---

## Contents

- Project overview
- Frontend features
- Tech stack
- Architecture and flow
- API Endpoints
- Database schema
- Environment variables
- Install & run
- Design decisions
- RabbitMQ click synchronization
- GitHub Actions and Render workflow
- Custom alias validation and collisions
- Saved-link copying and favorites

---

## Project overview

This repository implements a URL shortening service with a user-friendly frontend and a backend API.

Key functionality:

- Shorten long URLs into compact shared links
- Optional custom alias support with collision handling
- Redirect service that increments click counts
- Click analytics for single and bulk short codes
- History of recent shortened links stored in browser localStorage
- Up to five pinned favorites, kept separately from the ten rolling recent links
- Compact copy button for every saved short URL (up to 15 rows)
- QR code generation, download, and native sharing support
- Bulk delete of selected links from history

The backend lives in `server/` and the frontend lives in `client/`.

## Frontend features

The React UI provides:

- URL input and optional custom alias input
- Short link generation with copy-to-clipboard
- Local history of recent shortened links saved in `localStorage`
- Refresh analytics for all stored links via `/api/analytics`
- Bulk delete of selected short links
- QR code generation and download using `client/src/utils/generateQr.js`
- Native share support for modern browsers

## Tech stack

- Frontend: React + Vite
- Backend: Node.js + Express
- Database: PostgreSQL (via `pg`)
- Short-code generation: `nanoid`
- Request validation: `express-validator`
- API client: Axios

## Architecture and flow

### Backend structure

- Routes: `server/src/routes/urlRoutes.js`
- Controllers: `server/src/controllers/urlController.js`, `server/src/controllers/analyticController.js`
- Models: `server/src/models/urlModel.js`
- Config: `server/src/config/db.js`
- Utils: `server/src/utils/generateCode.js`
- Validation middleware: `server/src/middlewares/validateUrl.js`

### Sequence

1. User submits a URL and optional alias in the frontend.
2. Frontend calls `POST /api/shorten`.
3. Backend validates the URL, optionally checks alias collisions, and inserts a new record.
4. Backend returns a short URL built from `BASE_URL` and the generated code.
5. User can click the short URL, which calls `GET /:code` and redirects to the original URL while incrementing clicks.
6. The frontend loads analytics by calling `GET /api/analytics/:code` or `POST /api/analytics`.

## API endpoints

Base: the backend mounts routes under `/api` in `server/server.js`, and the redirect handler runs on `GET /:code`.

### POST /api/shorten

- Description: Create a new short URL.
- Request body:
  ```json
  {
    "originalUrl": "https://example.com/long-link",
    "customAlias": "optional-alias"
  }
  ```
- Success response:
  ```json
  {
    "success": true,
    "short_url": "<BASE_URL>/<shortCode>",
    "shortCode": "abc1234",
    "originalUrl": "https://example.com/long-link"
  }
  ```
- Notes: If `customAlias` is provided and already exists, the backend appends a short suffix to avoid collision.

### GET /:code

- Description: Redirect to the original URL for the given short code.
- Behavior: increments the `clicks` counter for the matched record.
- Response: `301` redirect to the original URL, or `404` JSON when not found.

### GET /api/analytics/:code

- Description: Retrieve click count for one short code.
- Response:
  ```json
  {
    "success": true,
    "data": { "clicks": 123 }
  }
  ```

### POST /api/analytics

- Description: Retrieve click counts for multiple codes at once.
- Request body:
  ```json
  { "codes": ["abc1234", "xyz6789"] }
  ```
- Response:
  ```json
  {
    "success": true,
    "data": [
      { "short_code": "abc1234", "clicks": 12 },
      { "short_code": "xyz6789", "clicks": 8 }
    ]
  }
  ```

### DELETE /api/url

- Description: Delete multiple shortened URLs by code.
- Request body:
  ```json
  { "codes": ["abc1234", "xyz6789"] }
  ```
- Response:
  ```json
  {
    "success": true,
    "deleted": [{ "short_code": "abc1234" }, { "short_code": "xyz6789" }]
  }
  ```

## Database schema

The backend expects a `urls` table with the following columns:

```sql
CREATE TABLE urls (
  id SERIAL PRIMARY KEY,
  original_url TEXT NOT NULL,
  short_code VARCHAR(255) UNIQUE NOT NULL,
  clicks INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now()
);
```

Notes:

- `short_code` must be unique.
- Model queries depend on `original_url`, `short_code`, and `clicks`.

## Environment variables

Backend environment variables (`server/.env`):

- `PORT` â€” server port, e.g. `5000`
- `DATABASE_URL` â€” PostgreSQL connection string
- `BASE_URL` â€” public base URL used in short link responses

Frontend environment variables:

- `VITE_API_URL` â€” backend base URL for API requests

## Install & run

### Backend

```bash
cd server
npm install
# create .env with PORT, DATABASE_URL, BASE_URL
npm run server
```

### Frontend

```bash
cd client
npm install
# create .env with VITE_API_URL or set the variable in your environment
npm run dev
```

## Design decisions

### Why PostgreSQL

- PostgreSQL is reliable and supports structured relational data.
- Unique constraints and stable query semantics are ideal for short-code storage.
- It handles analytics counters safely and can scale with more records.

### Why nanoid

- `nanoid` generates compact, collision-resistant short codes.
- The project uses `nanoid(7)` for a large enough namespace while keeping links short.
- Collisions on a custom alias are resolved by appending a short suffix.

### Why localStorage on the frontend

- Recent shortened links are preserved between page reloads.
- Local history enables refreshable analytics and bulk delete from the UI.

### Why Axios and Express

- Axios simplifies frontend API requests and JSON handling.
- Express keeps the backend lightweight and easy to extend.

## Redis latency benchmark

Measured on 2026-12-31 against the configured PostgreSQL and Upstash Redis services from this Windows development machine (Node.js v22.22.3). Raw timestamps, individual timings, and batch results are saved in [redis-latency-results.json](server/benchmarks/redis-latency-results.json).

| Redirect path | Requests | Mean latency | p50 | p95 | Serial requests/sec* |
| --- | ---: | ---: | ---: | ---: | ---: |
| PostgreSQL lookup + PostgreSQL click increment | 60 | 519.77 ms | 512.52 ms | 530.81 ms | 1.92 |
| Redis cache hit + Redis click tracking | 60 | 142.70 ms | 139.00 ms | 155.13 ms | 7.01 |
| Redis cache miss + PostgreSQL lookup + cache fill + Redis click tracking | 60 | 460.64 ms | 447.31 ms | 543.65 ms | 2.17 |

**Warm Redis redirects reduced mean latency by 72.55% (377.06 ms), or 3.64x faster, compared with the database baseline.** p95 latency fell by 70.78%. These results include moving click tracking from PostgreSQL updates to Redis counters; they do not isolate the benefit of URL caching alone. The database baseline is reconstructed using the existing model functions, not a benchmark of a historical commit.

Method: a local Express HTTP harness invokes the existing redirect controller for both Redis paths, with the application's CORS and JSON middleware. Each mode runs three batches of 20 measured requests, with three unmeasured warmups per batch and rotated mode order. Concurrency is 1. Every response was checked for HTTP 301 and the expected Location header; all 180 measured requests passed. Redirects are not followed, so destination-site latency and browser redirect caching are excluded. Per-request console logging is suppressed for all modes.

The hit path is prewarmed; the miss path deletes only the temporary URL's cache key before each request, outside the timed interval. The benchmark creates one temporary database record and removes that record, its Redis keys, and its active-clicks membership afterward. Cleanup completed successfully.

*Serial requests/sec is 1000 divided by mean request latency, excluding setup, warmup, and cache eviction. It is not maximum sustainable throughput. These are small-sample, single-client development measurements over real remote-service connections, not production load-test results. Network distance, service load, concurrency, and cache-hit ratio can change results. Redis click synchronization back to PostgreSQL is outside the timed request. The hit path in this historical run used three sequential Redis REST operations (GET, INCR, SADD). The current implementation combines INCR and SADD in one Lua call; these measurements predate that change.

To reproduce with the credentials in `server/.env` (`DATABASE_URL`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`):

```bash
cd server
node benchmarks/redis-latency.js
```

This overwrites the raw JSON result file; the table above records this completed run.

## Usage notes

- The frontend stores up to 10 recent unpinned links plus 5 pinned favorites in localStorage. Use **Pin** beside a link to keep it at the top when new links are created. At five favorites, unpin one to make room. Unpinned favorites return to the front of recent history; explicitly deleting a favorite removes it too.
- Favorites persist after reload in the same browser. There are no user accounts or cross-device synchronization; clearing browser storage removes saved history and favorites.
- Click analytics can be refreshed manually from the UI.
- QR generation and native sharing improve link distribution.

## RabbitMQ click synchronization

Redirects record clicks in Redis. A scheduled HTTP request publishes immutable batches to RabbitMQ and processes queued batches into PostgreSQL. Queue work is outside the redirect request. Analytics endpoints report committed PostgreSQL totals, so counts are eventually consistent.

**Current deployment: Render Free Web Service + GitHub Actions every five minutes.** Follow the [step-by-step free worker setup](docs/free-worker-setup.md). The root [render.yaml](render.yaml) uses `type: web`, `plan: free`, and `npm run worker:http`. It does not create a paid background worker.

The new service exposes `GET /health` and authenticated `POST /internal/process-clicks`. Set a random `WORKER_SECRET` of at least 32 characters and send it as `Authorization: Bearer <secret>`. A request snapshots up to 20 codes, publishes up to five batches, and processes up to five messages. It stops taking more work after 12 seconds and interrupts active database/RabbitMQ work at 20 seconds; cleanup may add a few seconds. A 90-second owner-token Redis lock prevents ordinary overlapping requests. Unfinished work is retried on subsequent scheduled calls.

`/health` checks liveness only. Logs report `Click sync result` with published/processed/quarantined counts; `limited: true` means a processing limit was reached. Free-tier cold starts and scheduler delays mean this is not immediate analytics. The existing daily Vercel cron is retained until you verify the replacement; then remove it and redeploy Vercel as described in the setup guide.

```mermaid
flowchart LR
    Redirect --> Redis[Redis counters]
    Redis --> Producer[Scheduled batch producer]
    Producer --> RabbitMQ
    RabbitMQ --> Worker[Node.js worker]
    Worker --> PostgreSQL
```

### Why RabbitMQ instead of Kafka and other queues

1. **The workload is a background task.** Each batch needs to update PostgreSQL successfully. RabbitMQ manual acknowledgements fit that lifecycle; Kafka's retained event log, offsets, and historical replay are not required for these aggregate counts.
2. **Explicit delivery controls.** Durable quorum queues, persistent messages, publisher confirmations, and consumer prefetch provide the controls this worker needs. Database batch IDs handle duplicate deliveries; broker acknowledgements alone do not provide exactly-once database writes.
3. **Portable deployment.** RabbitMQ can run locally in Docker or on managed infrastructure using AMQP. This avoids tying delivery to an HTTP push service such as QStash or an AWS-specific integration such as SQS. It does require operating or paying for a broker and a worker.
4. **Separate queue storage from Redis caching.** Compared with a Redis-backed BullMQ deployment, RabbitMQ puts confirmed jobs in a separate broker. Redis still holds counters and pending batches, so durable Redis configuration remains essential.

These are workload and deployment choices, not a claim that RabbitMQ is universally faster or cheaper. Kafka would be worth reconsidering for retained individual click events consumed by multiple analytics systems. See [RabbitMQ reliability](https://www.rabbitmq.com/docs/reliability), [quorum queues](https://www.rabbitmq.com/docs/quorum-queues), and [Kafka design](https://kafka.apache.org/design/).

### Correctness and recovery

- `urlService.js` records the increment and active-code membership in one Redis Lua script. Redis failures now reach the controller's 500 handler instead of being silently turned into a 404.
- The producer atomically moves up to 100 active codes into a batch with a UUID. It clears only captured counters and memberships; new clicks accumulate separately. Pending batches have no TTL.
- Each run claims up to 20 due batches for 60 seconds, then publishes persistent messages with mandatory routing and publisher confirmations. Expired claims can be retried; duplicates remain safe.
- The worker inserts the batch ID into `processed_click_batches` and increments matching URL rows in one PostgreSQL transaction. An existing batch ID skips the updates. Transaction failure rolls back both the receipt and counts.
- After commit, the worker removes the Redis pending batch, then acknowledges RabbitMQ. A crash or cleanup failure can cause redelivery but cannot apply the same batch twice.
- Worker concurrency is one per process. Processing failures wait five seconds before requeueing. The queue disables the quorum delivery limit so a prolonged database outage does not silently discard jobs. Invalid payloads are confirmed into the durable `.failed` queue before acknowledging the original.
- Broker outages leave clicks in Redis; producer crashes leave recoverable pending batches. Run the producer repeatedly to reconcile them. Monitor queue depth, `.failed` messages, worker errors, and pending batch age. Persistently failing valid batches require operator intervention.

The guarantee is duplicate-safe application of a batch, not exactly-once capture of every HTTP request. Ambiguous Redis network failures and client retries can still affect request-level counting. Redis accounting keys must not expire or be evicted; configure durable storage and a suitable memory policy. A single-node development broker is not highly available; production quorum replication requires multiple broker nodes. Never delete database batch receipts while old messages can be replayed. Missing/deleted URLs are intentionally skipped. Do not reuse short codes while old batches remain outstanding.

### Optional continuous-worker setup (alternative to the free HTTP service)

1. Run `cd server` and `npm install`.
2. Set `RABBITMQ_URL` in `server/.env` and in the producer/worker deployment environments. Use an authenticated `amqps://` endpoint for a remote broker. `RABBITMQ_QUEUE` defaults to `url-shortener.click-batches.v1`. See [server/.env.example](server/.env.example) for required settings.
3. Run `npm run migrate:clicks` to create the batch receipt table. This additive migration does not change existing URL rows.
4. Disable the old sync handler and ensure no old invocation remains in flight before deploying the new producer and redirect code. The new producer understands existing `click:<code>` and `active_clicks` keys. Previously lost or duplicated counts cannot be reconstructed automatically.
5. Run `npm run worker:clicks` as a persistent process with restart supervision, separate from the Vercel request handler.
6. Run `npm run publish:clicks`, or invoke the existing authenticated `GET /api/internal/sync-clicks` endpoint. Its success response reports batches published, not database synchronization completion. Verify worker logs and PostgreSQL analytics afterward.

For a local development broker (Docker required):

```bash
cd server
docker compose -f compose.rabbitmq.yml up -d
# Set RABBITMQ_URL=amqp://guest:guest@localhost:5672 in .env
npm run migrate:clicks
npm run worker:clicks
# In another terminal, from server/:
npm run publish:clicks
```

The existing `vercel.json` schedule remains daily. PostgreSQL analytics can therefore lag by a day or longer if work exceeds the per-run limit. For fresher counts, schedule the producer every minute on infrastructure that supports it. Each invocation snapshots at most 100 codes and sends at most 20 pending batches; size the schedule to drain the incoming workload. The standalone publish command can run through an external scheduler. Do not start an endless worker inside an HTTP request.

### Validation

`npm test` runs offline tests for validation, failed publishing, duplicate suppression, rollback, cleanup ordering, confirmations, unroutable messages, and broker negative acknowledgements.

The opt-in integration test uses the configured Redis/PostgreSQL services with isolated temporary keys and a temporary database schema. It requires permission to create/drop that schema. In PowerShell:

```powershell
cd server
$env:RUN_CLICK_INTEGRATION='1'
node --test test/clickBatches.integration.test.js
Remove-Item Env:RUN_CLICK_INTEGRATION
```

Validation after the HTTP-worker implementation: 19 local/unit tests passed, the live Redis/PostgreSQL integration test passed, and a separate live RabbitMQ test passed (21 total). Coverage includes authentication, overlap handling, bounded message processing, failure before acknowledgement, duplicate-safe database updates, and RabbitMQ redelivery after closing an unacknowledged connection. Temporary database/Redis data and RabbitMQ test queues were removed. Render deployment and scheduler configuration still require the manual setup above.

To run the isolated broker test, set `RUN_RABBIT_INTEGRATION=1` and run `node --test test/rabbitmq.integration.test.js` from `server/`. It creates temporary quorum queues on the configured broker, verifies confirms/redelivery, and removes them afterward. Ordinary `npm test` skips both external-service integration tests unless explicitly enabled.

## GitHub Actions and Render workflow

```mermaid
flowchart TD
    User[Open short URL] --> API[Vercel redirect API]
    API --> Redis[Redis: increment click counter atomically]
    Actions[GitHub Actions: every five minutes] -->|Authenticated POST| HTTP[Render Free HTTP worker]
    HTTP -->|Snapshot pending counters| Redis
    HTTP -->|Publish confirmed batches| RabbitMQ
    RabbitMQ -->|Fetch up to five messages| HTTP
    HTTP -->|Transaction: receipt plus increments| PostgreSQL
    HTTP -->|After commit: cleanup and acknowledge| RabbitMQ
    Refresh[Frontend Refresh] --> Analytics[Vercel analytics API]
    Analytics --> PostgreSQL
```

The workflow is [.github/workflows/sync-clicks.yml](.github/workflows/sync-clicks.yml). It supports manual dispatch and a five-minute schedule, prevents overlapping GitHub jobs, validates its configuration, and reports HTTP status-specific errors. Push it to the default branch, then select **Actions > Sync click counts > Run workflow**. Re-running an old failed job uses that run's older workflow version; start a new run after pushing changes.

GitHub needs only `WORKER_URL` (the Render HTTPS base URL, with no endpoint path) and `WORKER_SECRET`. GitHub does not directly connect to Redis, RabbitMQ, or PostgreSQL. Render needs `DATABASE_URL`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `RABBITMQ_URL`, `RABBITMQ_QUEUE`, and the same `WORKER_SECRET`. Secrets entered on GitHub are not copied to Render. Never put these credentials in frontend variables.

Render configuration: Web Service, Free instance, root directory `server`, build `npm ci --omit=dev`, start `npm run worker:http`, health check `/health`. [render.yaml](render.yaml) contains these settings. Full manual instructions are in [free-worker-setup.md](docs/free-worker-setup.md). Use either GitHub Actions or cron-job.org as scheduler. Remove the legacy Vercel daily cron after verifying the replacement.

Refresh reads PostgreSQL; it does not initiate synchronization. Expect the next successful scheduled run plus processing delay. Free-service cold starts, scheduler delays, and backlog can extend that time. HTTP 401 indicates authentication failure; 404/405 indicates a wrong route/service/deployment; 502/503/504 requires checking Render startup and processing logs. A health response proves liveness, not working database connections.

## Custom alias validation and collisions

- Optional aliases are trimmed. Empty text requests a generated seven-character code.
- Custom aliases accept 3-20 ASCII letters, digits, underscores, and hyphens. They are case-sensitive. Invalid input returns HTTP 400 with a visible frontend error.
- Reserved aliases (case-insensitive) are `api`, `health`, `internal`, `admin`, `favicon`, `robots`, and `sitemap`.
- The database unique constraint on `urls.short_code` arbitrates collisions. Inserts use `ON CONFLICT (short_code) DO NOTHING`; there is no availability-check race between concurrent requests.
- The requested alias is attempted first. If taken, a four-character random suffix is appended, e.g. `portfolio-Ab_2`. Further suffix collisions are retried. Generated short-code collisions are retried too. Six unsuccessful attempts return HTTP 503 so the user can retry. Existing links are never overwritten by creation.
- The frontend displays the actual allocated alias when a suffix was needed. Aliases have no account ownership or reserved-name claim system; this is intended for a personal project.

Before deployment, run from `server/`:

```powershell
npm.cmd run migrate:aliases
```

This migration widens `short_code` to `VARCHAR(255)` to accommodate aliases and suffixes if your older database used a shorter column. Keep the existing unique constraint. The migration is supplied but is not automatically applied to your production database. Existing short codes and URLs remain unchanged. As described above, avoid reusing deleted short codes while old click batches remain pending.

## Saved-link copying and favorites

Every row has a small two-sheet copy icon next to its short URL, including all five possible pinned favorites and ten recent links. It copies that row's URL without opening it or increasing its click count. Buttons support keyboard focus, accessible labels, and a tooltip. Successful copies show a toast; clipboard failures show a manual-copy suggestion. Clipboard access requires a supported browser and secure context (HTTPS or localhost).

Favorites survive new-link creation and reload in the same browser; unpinned history rolls over at ten links. There is no user-account or cross-device synchronization.

Validation commands: backend `npm test`; frontend `npm run build`, `npm run lint`, and `node --test test/linkHistory.test.js`. Alias tests cover invalid/reserved names, repeated suffix collisions, random-code collisions, retry exhaustion, and unrelated database errors.

Latest checks for the copy/alias update: 23 backend tests passed (two opt-in external integration tests skipped), all three saved-history tests passed, and the frontend build and lint passed. Browser clipboard interaction was not automated. The alias-column migration has not been applied to the deployed database.
