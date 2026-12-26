# Our models

- `price/`: price range, trained by `training/train.py`
- `feed/`: personal feed, trained by `training/feed.py`

Each folder's `report.json` holds the test results.

The files contain average prices, word weights and decision trees learned from [MerRec](https://huggingface.co/datasets/mercari-us/merrec) (Mercari, 2023, CC BY-NC 4.0). They hold no listings or users. **Non-commercial use only:** a paid or ad-funded version needs a model trained on other data.
