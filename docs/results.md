# Models and results

Back to the [project page](../README.md). How each AI part was tested, including where it falls short.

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
