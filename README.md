![Loop: second-hand clothes, with AI doing the boring parts](docs/images/banner.png)

# Loop

A mobile marketplace for second-hand clothes and sneakers. Take one photo, and AI writes the listing and suggests a price. Buyers get a personal feed, search by photo, and an assistant they can ask in plain words.

I built it as a portfolio project: the iPhone and Android app, the database, the AI service, and the price and feed models.

![From one photo to a listing with a price](docs/images/demo.gif)

**[Download the full demo video](https://github.com/mmahmood233/loop/raw/master/docs/demo/loop-demo.mp4)** (98 seconds, 2 MB)

## Highlights

- **Two models I trained myself.** The price model learned from 551,000 real listings. The feed model learned from what 15,023 shoppers looked at.
- **Tested against simple rules.** Both were scored on data they had never seen, and the [results](docs/results.md) include where they fall short.
- **AI with limits.** GPT never touches the database. The assistant suggests a search, and the app runs it with the user's own permissions.
- **Security in the database.** Row-level rules decide who can read and change what, with 113 database tests.

## What it does

<table>
<tr>
<td align="center" width="33%"><img src="docs/images/listing.png" alt="Listing form filled in from a photo of a hoodie" width="230"><br><b>Photo to listing</b><br>Title, category, brand, condition and description</td>
<td align="center" width="33%"><img src="docs/images/price.png" alt="Suggested price of $13 with reasons" width="230"><br><b>A price with reasons</b><br>It also says when it is unsure</td>
<td align="center" width="33%"><img src="docs/images/assistant.png" alt="Assistant finding a black blazer and answering a price question" width="230"><br><b>Shopping assistant</b><br>Finds real items and answers price questions</td>
</tr>
<tr>
<td align="center" width="33%"><img src="docs/images/feed.png" alt="Personal feed showing red tops" width="230"><br><b>A feed that learns</b><br>Follows what you open and save</td>
<td align="center" width="33%"><img src="docs/images/photo-search.png" alt="Search results for a photo of a red sweater" width="230"><br><b>Search by photo</b><br>Finds the items that look closest</td>
<td align="center" width="33%"><img src="docs/images/scam-warning.png" alt="Chat with a warning under a message asking to pay outside the app" width="230"><br><b>Scam warnings</b><br>Flags requests to pay outside the app</td>
</tr>
</table>

**Also built:** offers that reserve the item, suggested replies, alerts for saved searches, similar items, reviews, tips for items that don't sell, checks for replicas and copied photos, reporting and blocking, a review screen for held items, push notifications, and analytics that only run if the user agrees.

## Results

| Part | Result | Compared with |
|---|---|---|
| Price model | 30.4% median error | 36.4% for the median price of similar items |
| Personal feed | 0.584 NDCG@20 | 0.435 for the shopper's usual categories and brands |
| Scam detection | 100% caught, 2% false alarms | 44% caught with rules alone |

The price model shows no gain on sold sneakers, and the 200 scam test messages were written by GPT, so expect lower scores on real ones. [How everything was measured](docs/results.md)

## How it works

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

The background worker has full database access through a secret key that stays on the server. It uses fixed code to save its results.

| Part | Built with |
|---|---|
| App | React Native, Expo, TypeScript |
| Backend | Supabase: Postgres, sign-in, photo storage, live updates |
| AI service | Python, FastAPI, GPT through Codex or the OpenAI API |
| Models | LightGBM for prices and the feed, FashionSigLIP for photos |

```
app/            the mobile app
supabase/       database, security rules and their tests
services/ai/    AI service, training code and trained models
docs/           setup, results and design
```

## Run it

You need Node 22, Docker, the Supabase CLI, Python 3.12, and Xcode or Android Studio. The [setup guide](docs/setup.md) covers every step, including demo items and test users.

**More to read:** [design](docs/design.md) · [models and results](docs/results.md) · [how the app talks to the AI service](docs/ai-contract.md)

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

The price and feed models were trained on [MerRec](https://huggingface.co/datasets/mercari-us/merrec), which is **non-commercial only** (CC BY-NC 4.0).
