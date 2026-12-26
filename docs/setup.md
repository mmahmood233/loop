# Set up Loop

Back to the [project page](../README.md).

## Run it
You need Node 22, Docker, the Supabase CLI, Python 3.12 and Xcode or Android Studio.

1. Database, from the project folder: `supabase start`
2. App settings: copy `app/.env.example` to `app/.env.local` and add the publishable key from `supabase status`
3. AI settings: copy `services/ai/.env.example` to `services/ai/.env`, then fill in `SUPABASE_URL` and `SUPABASE_ANON_KEY` (the same publishable key). For similar items, safety checks and price tips, also add `SUPABASE_SECRET_KEY`. Without it, **new listings stay on "Being checked"**. Never put that key in the app.
4. AI service, from `services/ai`:
   ```bash
   python3.12 -m venv .venv && .venv/bin/pip install -e '.[dev,train]'
   ```
   ```bash
   ./get_image_model.sh
   ```
   ```bash
   ./run.sh
   ```
   The second command downloads the 94 MB photo model.
5. Demo items, from the project folder: `services/ai/.venv/bin/python supabase/seed_demo.py` (add `--reset` to replace them). It also creates three test users: `maya@example.test`, `sam@example.test`, and `rae@example.test`, who can review items. Their password is in that file and only works on your own database
6. App, from `app`: `npm install`, then `npx expo start`

The default addresses work in the iPhone simulator. For an Android emulator, first run this so it can reach your computer:
```bash
for p in 8081 56421 8010; do adb reverse tcp:$p tcp:$p; done
```

## Choosing the AI
Set `AI_PROVIDER` in `services/ai/.env`:

| Value | Use |
|---|---|
| `fake` | Tests and offline work. Fixed answers. |
| `codex` | Development on your own computer, using your ChatGPT plan through the Codex CLI. It refuses requests from other machines. |
| `openai` | Anything other people will use. Needs `OPENAI_API_KEY`. |

## Firebase Analytics
Without Firebase files the app still runs, and prints events to the developer console. To turn it on:

1. In the [Firebase console](https://console.firebase.google.com/), create a project with Google Analytics enabled.
2. Add an iPhone app and an Android app, both with the ID `com.loopmarketplace.app`.
3. Put `GoogleService-Info.plist` and `google-services.json` in `app/`. Git ignores both.
4. Make a development build, because Expo Go can't include Firebase: `npx expo run:ios` or `npx expo run:android`. Xcode may fail if the project's folder path contains spaces.

Use Xcode 26.2 or newer: the current Firebase and Expo 58 don't compile with 26.0.

Collection is off until the user agrees, and can be changed in Settings. Every event is listed in `app/src/lib/analytics.ts`. None contain names, IDs, messages, search text or prices.

## Push notifications
Alerts always show inside the app. To also send them to phones:

1. Create an Expo project: `npx eas-cli init`, from `app`.
2. Make sure its ID is in the app config under `extra.eas.projectId`.
3. For iPhone, you also need a paid Apple developer account. For Android, add your Firebase key to the Expo project.
4. Make a development build and turn on Notifications in Settings.

A notification about a message says who wrote and about which item, not what they wrote.

## Reviewing items
Reviewers see "Review items" in Profile, with held and reported items to approve or reject. To make someone a reviewer, run this in the database:
```sql
insert into public.moderators select id from auth.users where email = 'their@email';
```

## Tests
```bash
cd services/ai && ./test.sh && .venv/bin/ruff check .
```
```bash
supabase test db
```
```bash
cd app && npx tsc --noEmit && npx expo lint
```
