# AI resale marketplace: design

**Date:** 2026-12-25
**Status:** approved; all four stages built. Not built: welcome screens, profile pictures, search by photo, taste from welcome choices, the assistant's price tool, photo tips and push notifications (alerts are in the app).
**Working name:** Loop (placeholder; check that a name is free before publishing)

## 1. What we're building

A mobile app for buying and selling second-hand clothes and sneakers. You photograph an item, and the app writes the listing and suggests a fair price. Buyers get a personal feed and an assistant that finds items for them.

**Purpose:** a CV project that shows mobile, backend and machine-learning skills in one finished product.

**The 60-second demo**
1. Photograph a pair of sneakers.
2. A finished listing appears with a price range and the reasons for it.
3. On a second phone, a buyer who saved a matching search gets an alert.
4. The buyer makes an offer, and the seller gets a suggested reply.

### Finished means
- The app runs on iPhone and Android, and the demo above works from start to finish.
- The price model and recommender each beat a simple baseline on data they haven't seen.
- The README has a demo video, an architecture diagram, measured results and known limits.

### Not in the first version
Real payments, shipping, a web version, other product types, several languages or currencies, and public app store release. Prices are in US dollars, because the training data is.

## 2. Screens

| Screen | What it does |
|---|---|
| Welcome | Sign up, then choose sizes, favourite brands and styles, so the first feed isn't random |
| Home | Personal photo grid with filters |
| Search | Text search, search by photo, saved searches |
| Sell | Camera, AI-filled form, price range, publish |
| Item | Photos, details, price indicator, similar items, message and offer buttons |
| Inbox | Conversations, offers, suggested replies |
| Assistant | Chat that shows real item cards in its answers |
| Profile | Listings, favourites, alerts, settings, account deletion |

**Tabs:** Home, Search, Sell, Inbox, Profile. The Assistant opens from Home and Search.

**Style:** photos come first, with a neutral background, one strong accent colour and large type. It supports light and dark mode, screen readers and reduced motion. The key moment to polish is a photo turning into a finished listing. Every screen needs loading, empty, error and offline states.

## 3. Architecture

```
Expo app (iPhone + Android)
      |
      v
Supabase: accounts, Postgres + pgvector, photos, live chat, job queue
      |
      v
Python AI service (FastAPI)
  |- listing:   photo -> listing fields
  |- pricing:   fields -> price range
  |- discovery: search, similar items, feed ranking
  |- assistant: chat with tools
  `- safety:    listing and message checks
      |
      v
AI provider (photo reading, chat, reply suggestions)
  development: Codex CLI with a ChatGPT plan
  later:       OpenAI API
```

- **App:** Expo, TypeScript. Reads and writes ordinary data directly through Supabase, limited by row-level security.
- **Supabase:** the only place data is stored.
- **AI service:** checks the user's Supabase token on every request. Each module has its own interface and tests.
- **Secrets:** the AI key, Codex login and Supabase service key stay on the server or developer's Mac, never in the app.
- **AI provider:** all AI calls go through one interface with three versions: `codex` (development), `openai` (later) and `fake` (tests). Changing provider is a setting, not a rewrite.

## 4. AI engine

### 4.1 Photo to listing
**Input:** 1 to 4 photos. **Output:** title, category, brand, colour, condition, visible flaws, description, and a confidence level per field.

- Uses GPT-6 Luna with a JSON schema, so replies follow a fixed format.
- Low-confidence fields are highlighted for the seller. Size and brand stay empty unless a label or logo is readable.
- Nothing is published until the seller confirms.
- The app never claims an item is authentic.

### 4.2 Price model (our own)
**Input:** category, brand, condition, size, title. **Output:** low, middle and high price, plus the main reasons.

- LightGBM quantile models trained on log price, predicting the 10th, 50th and 90th percentiles.
- Reasons come from feature contributions and a summary such as "based on similar Nike sneakers in good condition".
- If there is too little comparable data, the app says so and shows a wider range or none.
- **Baseline to beat:** the median price for the same brand, category and condition.

The training prices are the prices shown on listings. Checked on 2026-12-25: all 1,361 sold items that were also seen on sale had the same price in both. So the app says "suggested listing price", not "what it will sell for".

**Results (October 2023 items, never used in training or tuning):**

| Test items | Count | Model's median error | Baseline | Improvement (95% interval) | Price inside range |
|---|---|---|---|---|---|
| All listings | 124,799 | 30.4% | 36.4% | 16.5% (15.7 to 17.0) | 82.5% |
| Sold items | 1,644 | 32.3% | 37.5% | 13.9% (7.9 to 19.9) | 81.1% |
| Sold sneakers | 229 | 32.8% | 32.3% | none shown (-15.6 to 16.7) | 85.2% |

It meets the 15% target on all listings and narrowly misses it on sold items. Ranges are wide: the high end is typically four times the low end. An earlier version was also scored on October (10.7% on sold items); the changes after it were chosen on September data only.

Not built yet: the `price_estimates` table, and the assistant's price tool.

### 4.3 Search and recommendations (our own ranking)
1. **Find candidates:** image and text embeddings stored in pgvector, combined with filters for size, price and category.
2. **Rank them:** a LightGBM ranker using brand and category interest, price fit, size match, text similarity and freshness.
3. **Mix them:** limit repeats and reserve some places for new items.

The ranker uses features rather than item IDs, so what it learns from the public data can carry over to our items. New users get a feed from their welcome choices.

**Baseline to beat:** most popular items in the user's preferred categories.

**Result (stage 3):** NDCG@20 of 0.584 against 0.303 for that baseline and 0.435 for a stronger category and brand rule, on 7,909 shoppers from a later month. As built, only photos have embeddings, and the feed starts newest first instead of from welcome choices.

### 4.4 Assistant
A chat with a small set of tools: search items, get item details, get a price estimate, create a saved search, and draft an offer.

- It only mentions items returned by a tool, so it can't invent listings.
- Creating an alert or sending an offer needs a tap from the user.
- Listing text and messages are treated as untrusted data and can't give the assistant instructions.
- Tools run with the user's own permissions.

### 4.5 Safety
Rules run first and AI second. Checks cover prices far outside the expected range, photos copied from another listing, banned items, and messages that push people to pay or chat outside the app.

Results are **allow**, **warn** or **hold for review**. AI alone never bans an account. Users can report items and block people.

## 5. Automation

| Trigger | What happens |
|---|---|
| Listing published | Embeddings created, safety checks run, matched against saved searches |
| Saved search matches | Push notification, grouped to avoid spam |
| Item unsold for 14 days | Suggests a lower price or better photos; the seller decides |
| Every night | Refreshes user taste profiles and recalculates quality numbers |

Jobs run from a Postgres queue. Each can be repeated safely, retries three times, then goes to a failed-jobs list.

## 6. Main data

| Table | Holds |
|---|---|
| `profiles` | Name, photo, sizes, brands, styles |
| `listings` | Seller, details, price, status (draft, checking, active, held, reserved, sold) |
| `listing_photos` | File location, order, image fingerprint |
| `listing_embeddings` | Image and text vectors, model version |
| `events` | Views, likes, skips, saves, offers |
| `saved_searches` | Filters, text, alert settings |
| `conversations`, `messages` | Buyer and seller chat |
| `offers` | Amount, status, expiry |
| `price_estimates` | Low, middle, high, model version, seller's final price |
| `reports`, `blocks`, `safety_checks` | Safety records |
| `jobs` | Automation queue |

Drafts, messages, offers, events and saved searches are visible only to the people involved. Location data is removed from photos on upload.

## 7. Training data

| Dataset | Use | What I checked | Limits |
|---|---|---|---|
| [MerRec](https://huggingface.co/datasets/mercari-us/merrec) (Mercari, 2023) | Price model, ranker | Exact prices, brand, size, condition, categories; views, likes, offers and purchases | **Non-commercial licence (CC BY-NC 4.0)**; no photos; 2023 US prices |
| [Second-Hand Fashion v3](https://zenodo.org/records/13788681) (RISE) | Test photo reading, fill the demo with clothes | 31,638 items with photos; CC BY 4.0, credit required | **No shoes** among its 30 clothing types; prices are only broad bands |
| Our own photos | Sneaker testing and demo items | Not collected yet | Need about 100 pairs, with permission |

Two consequences:
- The second dataset can't train the price model. About 88% of its items fall in the two bands below 100 SEK. (I checked prices and clothing types on the 28,248-item [front-photo version](https://huggingface.co/datasets/fnauman/fashion-second-hand-front-only-rgb), not the full download.)
- MerRec is fine for a non-commercial portfolio. **If this ever becomes a business, the models must be retrained on data licensed for that.** This includes adding ads or fees.

MerRec has over a billion events, so we use a sample of clothing and shoe rows, not the full download.

**First check, before building the price model:** count the usable shoe listings in that sample. I confirmed the Men and Women categories but not the amount of shoe data. If there are fewer than 20,000 distinct shoe listings, we take a larger sample. If that fails, we launch price estimates for clothes only.

**Result:** passed. The sample has 796,997 different items, including 85,114 sneakers and 11,236 sales. It was 150 of 2,170 files (5.8 GB), read into memory and never saved to disk.

## 8. Measuring quality

| Part | Measure | Target |
|---|---|---|
| Price | Median percentage error | At least 15% lower than baseline |
| Price | How often the real price is inside the range | 75% to 85% (range is designed for 80%) |
| Recommendations | NDCG@20 | At least 10% better than baseline |
| Photo reading | Correct category / condition within one level | 90% / 80% on 200 hand-checked items |
| Assistant | Answers with only real, matching items | 95% on 50 test questions |
| Safety | Scam messages caught / normal ones wrongly flagged | 85% / under 5% on 200 test messages |

Targets are starting goals, not predictions. We report real results even if they miss.

**Avoiding misleading results:** training uses earlier months and testing uses later ones. The same item never appears in both, and repeated events for one item count once for pricing.

## 9. When things go wrong

| Problem | What the user sees |
|---|---|
| AI service down or slow | Browsing, selling by hand and chat still work |
| Photo unclear | A request for a better photo, with the form still editable |
| No reliable price | "Not enough similar items" and a manual price box |
| Lost connection | Draft kept on the phone, upload retried |
| Safety check fails to run | Listing stays in "checking" and is retried, not published unchecked |
| AI spending limit reached | AI features pause with a clear message; the rest works |

## 10. Cost

**Development: Codex CLI.** Uses the developer's ChatGPT plan, so there is no API bill. Tested on 2026-12-25 with GPT-6 Luna:

| Test | Time | Tokens | Result |
|---|---|---|---|
| Photo to listing | 6 s | 24,432 | Valid format; garment type and colour matched the photo |
| Assistant picks a search | 5 s | 21,884 | Correct filters |
| Listing containing a hidden instruction | 6 s | 21,939 | Ignored the instruction |

These are single tests, not a quality score. Codex adds roughly 20,000 tokens of its own to each call, which uses up plan limits, so it is **only for local development by the plan's owner**. It must never serve other users. It runs read-only, in an empty folder, with a time limit and one or two calls at once.

**Later: OpenAI API.** GPT-6 Luna costs $0.10 per million input tokens and $0.50 per million output tokens, and supports images and structured outputs. I estimate well under one cent per photo listing. Switch before anyone else uses the app. ChatGPT Pro and Business plans can claim monthly API credits; Plus is not listed as eligible.

**Not chosen: Sign in with ChatGPT.** It lets users spend their own plan in an app, but hosted apps need OpenAI's approval.

Limits: 20 AI listings and 50 assistant messages per user per day, plus a monthly spending cap. Hosting prices need checking before we deploy.

## 10a. Analytics

Firebase Analytics, added at the owner's request. It stays off until the user agrees, and they can change their mind in Profile. Events cover screens opened and key steps such as publishing or making an offer. They never contain names, IDs, messages, search text or prices. Advertising features are off. It needs a development build and the project's own Firebase files; without them, events only print to the developer console.

## 11. Testing

- **App:** component tests, plus end-to-end tests for selling, searching and making an offer.
- **Database:** tests proving one user can't read another's private data.
- **AI service:** unit tests with saved AI replies, so they're free and repeatable.
- **AI quality:** the section 8 measurements run separately and save a report per model version.
- **Automatic checks:** GitHub Actions runs type checks and tests on every change.

## 12. Build order

Each stage gets its own detailed plan and ends with something to show.

| Stage | Builds | Done when |
|---|---|---|
| 1. Marketplace | Accounts, manual listings, browsing, favourites, chat, offers, reporting and blocking | Two phones can list an item, chat and agree on an offer |
| 2. Smart selling | AI service, photo to listing, price model | A photo becomes a priced listing, with measured results |
| 3. Smart buying | Search, similar items, feed ranking, assistant | Two users with different tastes see different feeds |
| 4. Automation and polish | Alerts, safety checks, price tips, design polish, README, video | The full 60-second demo works |

If time runs short, stages 1 and 2 already make a complete CV project.

## 13. Main risks

| Risk | Response |
|---|---|
| Too little shoe data | Check it first (section 7) |
| Learning from Mercari doesn't carry over to our items | Use general features, compare with the baseline, and state the limit |
| The project is too big to finish | Four separate stages, each worth showing |
| An empty app looks bad in demos | Fill it with licensed photos, clearly marked as demo items |
