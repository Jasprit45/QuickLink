# Free scheduled click synchronization

The API stays on Vercel. A Render Free **Web Service** publishes Redis batches and consumes RabbitMQ messages during authenticated HTTP requests. It does not run an endless consumer. The root `render.yaml` creates only this free web service; it does not provision databases or a broker.

## 1. Push the implementation

Commit and push the updated backend, lockfile, and `render.yaml` to your GitHub deployment branch. Never commit `server/.env`. If using a previous paid worker, create a new service: Render cannot change a service's type from worker to web.

## 2. Generate a worker secret locally

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Store this value privately. It goes in Render and the scheduler, not the frontend or GitHub source. The service requires at least 32 characters. This is separate from the Vercel `CRON_SECRET`.

## 3. Create the Render service

In Render choose **New > Web Service**, connect `Jasprit45/QuickLink`, and choose the branch containing the changes. Use:

| Setting | Value |
| --- | --- |
| Name | `quicklink-click-sync-http` |
| Runtime | Node |
| Root directory | `server` |
| Build command | `npm ci --omit=dev` |
| Start command | `npm run worker:http` |
| Instance type | **Free** |
| Health check path | `/health` |

Alternatively create a Blueprint from `render.yaml` and enter the requested secrets. Use one setup method, not both. Confirm the service is Free before deploying.

Add these environment variables with the **same production service values** used by the Vercel API:

```text
DATABASE_URL
UPSTASH_REDIS_REST_URL
UPSTASH_REDIS_REST_TOKEN
RABBITMQ_URL
RABBITMQ_QUEUE
```

Set `RABBITMQ_QUEUE` to `url-shortener.click-batches.v1` unless you previously customized it. Use the complete authenticated remote `amqps://` broker URL, including its virtual host. Do not use a localhost broker. Also add:

```text
NODE_ENV=production
NODE_VERSION=22
WORKER_SECRET=<generated secret>
```

Render supplies `PORT`. No API `BASE_URL` or `CRON_SECRET` is needed here. The receipt-table migration must already have run against this PostgreSQL database (`npm run migrate:clicks` from server/ if still needed).

## 4. Check deployment

Logs should show `HTTP click worker ready`. Open `https://<your-render-service>/health` and expect `{"status":"ok"}`. This is a liveness check only: it does not connect to RabbitMQ/PostgreSQL or process clicks. A sleeping service can take time to wake.

## 5. Configure cron-job.org

**GitHub Actions alternative:** the repository includes `.github/workflows/sync-clicks.yml`. Use either Actions or cron-job.org, not both. For Actions, add repository secrets `WORKER_URL` (Render base URL, without `/internal/process-clicks`) and `WORKER_SECRET` (identical to Render). The database, Redis, and RabbitMQ secrets stay on Render and are not used by this workflow. Push the workflow to the default branch, then open Actions > Sync click counts > Run workflow. It calls the worker every five minutes at minutes 2, 7, 12, etc., and allows up to 120 seconds for cold starts and processing. Failed requests are retried by the next scheduled run, not an endless background process. GitHub schedules can be delayed and public-repository schedules are disabled after 60 days of inactivity. Standard hosted runners are free for public repositories; private repositories consume their plan's allowance. See [GitHub schedules](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows) and [billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions).

Create one scheduled job:

| Setting | Value |
| --- | --- |
| URL | `https://<your-render-service>/internal/process-clicks` |
| Request method | `POST` |
| Schedule | Every five minutes |
| Custom header name | `Authorization` |
| Custom header value | `Bearer <the exact WORKER_SECRET>` |
| Body | Empty |
| Failure notifications | Enabled |

The processing endpoint is POST-only. Opening it directly in a browser sends GET and will not run synchronization. Use the custom header, not Basic Authentication or a secret in the query string.

## 6. Verify counts

Create and open a new short link. Use the scheduler's manual test/run action. An example success response is:

```json
{"success":true,"published":1,"processed":1,"quarantined":0,"limited":false}
```

Look for `Click sync result` in Render logs, then Refresh the frontend analytics. Values depend on existing work; processed messages can include duplicate batches whose increments were already applied. Zero counts can mean no work or a pending batch's 60-second publishing claim has not expired. Run again after a minute if appropriate.

Stop any local continuous worker during this test so it cannot consume the test batch first. A request needs no continuously registered RabbitMQ consumer: this service fetches messages only while processing a request.

## 7. Cut over after successful verification

Remove the old `/api/internal/sync-clicks` cron entry from `server/vercel.json` and redeploy Vercel. If it was the only cron, the file can contain `{}`. It is retained in the repository until you finish verifying the new service. Disable other click-publishing schedules and stop any old persistent workers. Delete or suspend any paid Render worker you previously created; this Blueprint does not remove it automatically.

## Processing limits and recovery

- Each invocation snapshots up to 20 active codes, publishes at most five due batches, and processes at most five messages.
- New publish/consume work stops after 12 seconds. A 20-second deadline interrupts RabbitMQ and PostgreSQL operations. Redis requests time out after three seconds. Cleanup can extend the total request duration slightly.
- A 90-second Redis lock prevents ordinary overlapping HTTP jobs. Release uses owner-token comparison. A process crash leaves the lock to expire. PostgreSQL batch receipts remain the correctness protection if workers overlap after a lock expires.
- An interrupted transaction rolls back; a committed transaction whose acknowledgement is lost is safe to replay. Unacknowledged deliveries return to RabbitMQ when the request's connection closes. Immutable Redis batches are retained until successful processing.
- `limited: true` means a run reached a time/message limit; it does not prove a backlog exists. Another scheduled call continues work. A 503 means an operation failed or reached its deadline; already-committed work may still have succeeded.
- A malformed payload is confirmed into `<queue>.failed` before the original is acknowledged. Inspect these messages manually. Persistent failures of otherwise valid batches require investigation.
- Monitor queue depth and Redis pending-batch age. Five-minute calls can snapshot at most 20 active codes per call, so higher sustained traffic requires more capacity. Counts are eventually consistent; Refresh reads PostgreSQL only.
- Free Render services sleep after idle periods and are subject to free-tier usage limits. cron-job.org waits 30 seconds; a cold start can exceed that. Check logs and allow the next run to retry. Do not treat scheduler timeouts as proof of lost clicks.

See [Render Free limits](https://render.com/docs/free), [Blueprint fields](https://render.com/docs/blueprint-spec), and [cron-job.org methods, headers and timeout](https://cron-job.org/en/faq/).

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Startup exits | Required variables and minimum WORKER_SECRET length |
| 401 | Header must be exactly `Authorization: Bearer <secret>` |
| 404 on processing URL | POST method, correct service URL/path, latest deployment |
| `skipped: already_running` | Another invocation holds the lock; retry later |
| 503 | Broker/Redis/database availability, quorum queue support, receipt migration; inspect provider logs |
| Counts still zero | Correct service credentials, successful processed response, frontend Refresh, live short-link requests reaching the API |
| Scheduler timed out | Wake via `/health`, inspect logs, then retry; cold start may exceed 30 seconds |

Local optional testing: from `server/`, add WORKER_SECRET to `.env` and run `npm run worker:http`. It uses `.env` PORT if present; choose a different PORT if your API already uses it. Do not run the local processor against production while isolating a Render test.
