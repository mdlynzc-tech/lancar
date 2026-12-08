# Data

**Optional starter set only. Shaqilah decides which data the forecast uses.**

`coffee-shop-sales-revenue.csv` — Maven Roasters coffee-shop sales, **pipe-separated** (`|`).
149,116 sales lines, 1 Jan – 30 Jun 2023, 3 outlets (Astoria, Hell's Kitchen, Lower Manhattan), opening 06:00–20:00.

Columns: transaction_id | transaction_date | transaction_time | transaction_qty | store_id | store_location | product_id | unit_price | product_category | product_type | product_detail

Source: Kaggle `agungpambudi/trends-product-coffee-shop-sales-revenue-dataset` (originally Maven Analytics' "Coffee Shop Sales" sample). Licence: **CC0 Public Domain**.
If used: e.g. train Jan–May, test June. Label in the deck: "public sample data from a 3-outlet chain; a pilot retrains on the outlet's own POS".
