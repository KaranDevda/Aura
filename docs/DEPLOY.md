# Deployment

AURA has been run locally only. These steps have not been tried on a hosting provider, and the Dockerfile has not been built, because Docker was not available on the development machine.

## What the host must provide

- **WebSockets**, for live calls
- **HTTPS**. Browsers block the microphone without it
- **A persistent disk**, for the SQLite database and recordings
- **One long-running process.** Live calls are held in memory, so do not run several workers or use serverless functions

A container service or a small virtual machine fits. A region close to Moss and to your callers gives the lowest delay.

## With Docker

```bash
docker build -t aura .
docker run -p 8000:8000 -v aura-data:/data --env-file backend/.env \
  -e APP_ACCESS_TOKEN=choose-a-long-password -e CORS_ORIGINS=https://your-address aura
```

## Without Docker

```bash
cd frontend && npm ci && npm run build
cd ../backend && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Put a proxy that supports WebSockets and HTTPS in front of port 8000.

## Settings for a public address

| Variable | Value |
|---|---|
| `MOSS_PROJECT_ID`, `MOSS_PROJECT_KEY` | From the Moss Portal |
| `SARVAM_API_KEY` or another speech key | Suggested for a public demo |
| `APP_ACCESS_TOKEN` | A long password. Without it, anyone with the address can use your provider credit |
| `CORS_ORIGINS` | The public address |
| `DATABASE_URL`, `DATA_DIR` | On the persistent disk. The Dockerfile sets both |

Add keys in the host's secret settings, never in the repository.

## After deploying

1. Open the address and enter the access token.
2. On **Integrations**, press **Test connection** for each provider.
3. Hold one call by voice and one on a phone.
4. Run the benchmark from the Analytics page.
5. Restart the service and check that the conversations are still there.
