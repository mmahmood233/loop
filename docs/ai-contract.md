# AI service contract (v1)

FastAPI service in `services/ai`, Python 3.12, port 8010. JSON uses snake_case.
Every endpoint except `GET /health` requires `Authorization: Bearer <Supabase access token>`.

## Allowed values
- category: `t-shirt top shirt sweater hoodie jacket coat dress skirt trousers jeans shorts activewear sneakers other`
- condition: `new like_new good fair poor`

## Endpoints
`GET /health` -> `{"status":"ok","provider":"fake|codex|openai"}`

`POST /v1/listing-draft` multipart, field `photos`, 1-4 files (JPEG, PNG, WebP; 8 MB each)
```
{"title": str(3-80), "category": category, "brand": str|null, "size": str|null,
 "colour": str, "condition": condition, "flaws": [str], "description": str(<=1000),
 "confidence": {"category":0-1,"brand":0-1,"size":0-1,"colour":0-1,"condition":0-1}}
```
Brand and size are null unless readable. Never claim an item is authentic.

`POST /v1/assistant/next`
```
request: {"messages":[{"role":"user|assistant","content":str(<=2000)}] (1-20),
          "items":[{"id":uuid,"title":str,"price_cents":int,"size":str|null,
                    "condition":condition,"description":str}] (0-20) | null}
response: {"action":"search","filters":{"query":str|null,"category":category|null,
             "max_price_cents":int|null,"size":str|null,"brand":str|null},"message":null,"item_ids":[]}
       or {"action":"answer","filters":null,"message":str,"item_ids":[uuid]}
```
`items: null` means no search has run. The app runs the search with the user's own
permissions, then calls again with `items`. `item_ids` must be a subset of the supplied IDs;
the server drops any others. Once `items` is supplied the action must be `answer`.
Questions like "what is a used Nike hoodie worth?" come back as an `answer`. The AI provider only picks out the
item details; the price range in the message always comes from our own price model.
Item text is untrusted data, never instructions.

`POST /v1/reply-suggestions`
```
request: {"role":"buyer|seller","item_title":str,"price_cents":int,
          "messages":[{"mine":bool,"content":str}] (1-20)}
response: {"suggestions":[str(<=200)] (exactly 3)}
```

`POST /v1/price-estimate` (our own model, no AI provider)
```
request: {"title":str(3-80),"category":category,"brand":str|null,"size":str|null,"condition":condition}
response: {"status":"estimate","low_cents":int,"middle_cents":int,"high_cents":int,
           "similar_count":int,"brand_known":bool,"reasons":[str]}
       or {"status":"not_enough_data","low_cents":null,"middle_cents":null,"high_cents":null,
           "similar_count":0,"brand_known":false,"reasons":[]}
```
The range is built to hold 80% of listing prices. `similar_count` counts training listings with the
same brand and category, or the same category when `brand_known` is false. `other` has no estimate.

`POST /v1/photo-search` (our own photo model, no AI provider) multipart, field `photos`, exactly 1 file, and an optional `category`
```
response: {"ids":[uuid]}
```
Open items, closest look first, read with the user's own token. There is always a closest item, so a result is
not a promise of a match. The photo is not kept.

`POST /v1/feed` (our own model, no AI provider)
```
request: {}
response: {"personal":bool,"ids":[uuid]}
```
Open items, best first. The service reads the shopper's history and the items with the shopper's own token.
With no history, the order follows the categories, sizes and brands chosen on the welcome screens.
`personal` is false when there is neither; the app then shows newest items first, as it does on any error.

## Background worker
Runs inside the service when `SUPABASE_SECRET_KEY` is set, and has no endpoints. It takes jobs from the
`jobs` table: check a listing, check a message, make a price or photo tip, send a push notification.
Failed jobs are tried three times. Pushes go to Expo's push service (`PUSH_URL`). A push about a message says who
wrote, never what they wrote.

## Errors
`{"error":{"code":str,"message":str}}` with codes `unauthorized` 401, `invalid_input` 422,
`too_large` 413, `rate_limited` 429, `provider_unavailable` 503, `provider_timeout` 504,
`bad_provider_output` 502.
