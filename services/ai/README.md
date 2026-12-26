# Loop AI service

Small FastAPI service implementing the v1 contract in `../../docs/ai-contract.md`.

Run locally with the existing Python environment:

```sh
AI_PROVIDER=fake SUPABASE_URL=https://your-project.supabase.co SUPABASE_ANON_KEY=... .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8010
```

Providers are selected with `AI_PROVIDER=fake|codex|openai`. Codex is restricted to `APP_ENV=development` and a loopback `HOST`, and can be limited further with comma-separated `CODEX_ALLOWED_USER_IDS`. OpenAI requires `OPENAI_API_KEY`. Auth checks the user's bearer token against Supabase on each call. Requests use the caller's own permissions. Only the background worker uses `SUPABASE_SECRET_KEY`.

Daily quotas are held in memory and reset at UTC midnight. They are safe among concurrent requests in one process, but each worker/process has its own counters; use a shared store before running multiple workers.

## Price model

`./run.sh` starts the service with price ranges on. LightGBM needs OpenMP, which macOS lacks, so the script uses the copy inside scikit-learn (install the `train` extra). Without it the service still runs, but price ranges are off.

`python -m training.train` retrains the model. It reads about 5.8 GB of MerRec into memory (roughly 20 minutes at 5 MB/s), never saves the dataset, and replaces the files in `models/price`. On a Mac, set `DYLD_LIBRARY_PATH` as `run.sh` does. Results are in `models/price/report.json`. See `models/README.md` for the non-commercial licence.

## Personal feed

`python -m training.feed` retrains the ranker. It reads about 1.1 GB of MerRec into memory, never saves it, and replaces the files in `models/feed`. Results are in `models/feed/report.json`.

## Background worker

With `SUPABASE_SECRET_KEY` set, the service also checks new listings and messages, prepares photos for "Similar items" and photo search, writes price and photo tips, and sends push notifications. Without the key, new listings stay on "Being checked". Set `PUSH_URL` to a local address to see the pushes without sending them. Run `./get_image_model.sh` once for the photo model.

`python -m evals.safety` repeats the scam test on the 200 messages in `evals/messages.json`. It uses your AI provider. The price model, feed and photo model are not needed for it.

Run checks with `./test.sh` and `.venv/bin/ruff check .`.
