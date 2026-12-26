# Loop

A mobile marketplace for second-hand clothes and sneakers, with AI that turns a photo into a listing.

**[Watch the demo (98 seconds)](docs/demo/loop-demo.mp4)**: a new user picks their style, one photo becomes a live listing, a buyer gets an alert and makes an offer, and the seller answers with a suggested reply. It also shows photo search and the personal feed.

**Status:** all four stages of the [design](docs/superpowers/specs/2026-12-25-resale-marketplace-design.md) are built. [Known limits](#known-limits) lists what still needs your own accounts or a real phone.

## What works
- Accounts with profile pictures, listings with photos, browsing, search, saved items
- Welcome screens that ask for styles, sizes and brands, so the first feed fits the person
- Search by photo
- Chat between buyers and sellers, with offers that reserve the item when accepted
- Reporting, blocking and unblocking, and account deletion, with a review screen for held and reported items
- AI: photo to listing, a shopping assistant that also answers price questions, suggested replies
- Our own models: price range, and a personal "For you" feed that follows what you open and save
- Similar items, matched by photo and category
- Automation: alerts for saved searches, safety checks on listings and messages, price and photo tips for items unsold after two weeks
- Push notifications, once the app has an Expo project (see [Push notifications](#push-notifications))
- Usage analytics through Firebase, only if the user agrees

## How it fits together
```mermaid
flowchart LR
  app["Mobile app<br/>Expo, TypeScript"] -- "reads and writes as the user" --> db[("Supabase<br/>Postgres, photos, live updates")]
  app -- "photo, chat, price, feed" --> ai["AI service<br/>FastAPI"]
  ai -- "feed data, as the user" --> db
  worker["Background worker<br/>inside the AI service"] -- "takes jobs, saves results" --> db
  ai --> own["Our models<br/>price and feed"]
  ai --> llm["GPT, through Codex or OpenAI"]
  worker --> own
  worker --> llm
  worker --> photo["FashionSigLIP<br/>photo matching"]
```

| Folder | What it is |
|---|---|
| `app/` | iPhone and Android app (Expo, TypeScript) |
| `supabase/` | Database, security rules and their tests |
| `services/ai/` | AI service (Python, FastAPI) with swappable providers |
| `docs/ai-contract.md` | The agreement between the app and the AI service |

GPT never touches the database. The assistant suggests a search, and the app runs it with the user's own permissions. The background worker does have full access, through a secret key that stays on the server. It uses fixed code to save its results.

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

## Price model
Suggests a listing price and a usual range for clothes and sneakers. It learned from 551,000 US Mercari listings (May to August 2023) and was tested on October listings it had never seen.

| Test items | Model's median error | Simple baseline | Price inside the range |
|---|---|---|---|
| 124,799 listings | 30.4% | 36.4% | 82.5% (goal: 75 to 85%) |
| 1,644 sold items | 32.3% | 37.5% | 81.1% |
| 229 sold sneakers | 32.8% | 32.3% | 85.2% |

The baseline is the median price for the same brand, category and condition. The goal was 15% less error: the model reaches 16.5% on all listings and 13.9% on sold items, and shows no gain on sold sneakers. Ranges are wide, and prices are from 2023. The data, [MerRec](https://huggingface.co/datasets/mercari-us/merrec), is **non-commercial only** (CC BY-NC 4.0).

## Personal feed
A ranking model (LightGBM) trained on what 15,023 Mercari shoppers looked at, then tested once on 7,909 shoppers it had never seen, in a later month. The score is NDCG@20: 1.0 means everything the shopper went on to look at is at the top.

| Ranking | Score |
|---|---|
| **Our model** | **0.584** |
| Items from the shopper's usual categories and brands | 0.435 |
| Popular items in the shopper's usual categories | 0.303 |

That is 34% better than the stronger simple rule (goal: 10%). The other items in each test were picked at random, which is easier than a real shop, and it has not been measured on Loop's own users. The app adds two rules: no more than two alike in a row, and every fifth place goes to a new arrival. Same non-commercial data as the price model.

## Safety checks
Clear cases are decided by rules, and unclear ones by GPT. On 200 test messages:

| | Scams caught | Normal messages wrongly flagged |
|---|---|---|
| Rules and GPT | 100% (goal: 85%) | 2% (goal: under 5%) |
| Rules only | 44% | 2% |

GPT also wrote the test messages, so expect lower results on real scams. Suspicious messages get a warning. Listings that look like replicas, copied photos or banned items are held for review.

## Known limits
- Unclear messages are checked by GPT, so their warning can appear about six seconds after the message.
- The first photo decides which items count as similar. With few items for sale, some matches are loose.
- Tested in the iPhone simulator and an Android emulator with Expo Go, and in a browser as the second user. Taking a photo with the camera was tested on the Android emulator only. Not yet tested on a real phone.
- The browser version is only a development preview. Its tab bar covers part of the page, and confirmation pop-ups don't appear.
- On iOS 26.0, labels of tabs you haven't opened yet can look squashed until you tap them. It also happens with an unstyled tab bar, so it comes from the tab library or iOS.
- Push notifications were tested up to Expo's service with a local stand-in, and opening one was tested in the simulator. None has been delivered to a real phone.
- Firebase was tested in a native iPhone build with placeholder files: Analytics starts, and collects only after the user agrees. That test ran on Xcode 26.0, with Firebase 12.6.0 and one line of Expo changed. No event has reached a real Firebase project.
- The `openai` provider was tested against a local stand-in that checks the request format. The real, paid API has not been called.
- An unfinished listing keeps its text when the app closes, but not its photos.

## Credits
Demo photos: Nauman, F. (2024), [Clothing Dataset for Second-Hand Fashion v3](https://doi.org/10.5281/zenodo.13788681), CC BY 4.0, cropped and placed on a plain background. Demo prices are invented.

Photo matching: [Marqo-FashionSigLIP](https://huggingface.co/Marqo/marqo-fashionSigLIP), Apache 2.0.
