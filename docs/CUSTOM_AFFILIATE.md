# Custom Affiliate Networks & Stores

No network is hardcoded. Every store URL is built from a template in
`project.config.json`. You only edit config to add Myntra, Flipkart, Amazon,
Ajio, AliExpress, a custom shop, or anything else.

## URL templates

Each store has:

```json
{
  "label": "My Store",
  "urlTemplate": "https://shop.example.com/search?q={{query}}"
}
```

Supported placeholders:

| Placeholder | Replaced with | Example |
| --- | --- | --- |
| `{{query}}` | URL-encoded search query (defaults to product name) | `minimal%20ceramic%20lamp` |
| `{{slug}}` | URL-safe, lowercase hyphenated product name | `minimal-ceramic-lamp` |
| `{{product}}` | URL-encoded product name | `minimal%20ceramic%20lamp` |
| `{{product_id}}` | URL-encoded exact product ID (when supplied) | `SKU%20123` |
| `{{affiliate_tag}}` | URL-encoded tag from `store.affiliateTagEnv` | `yourtag-21` |

Unresolved `{{...}}` placeholders, embedded credentials, non-HTTPS URLs (when
`requireHttps: true`, the default), and hosts outside `allowedDomains` (when set)
are rejected loudly.

Examples:

```json
"myntra":   { "label": "Myntra",   "urlTemplate": "https://www.myntra.com/{{slug}}?rawQuery={{query}}" },
"flipkart": { "label": "Flipkart", "urlTemplate": "https://www.flipkart.com/search?q={{query}}" },
"amazon":   { "label": "Amazon",   "urlTemplate": "https://www.amazon.in/s?k={{query}}" },
"ajio":     { "label": "Ajio",     "urlTemplate": "https://www.ajio.com/search/?text={{query}}" }
```

## Adding a category

```json
{
  "id": "kitchen",
  "label": "Kitchen Organizers",
  "weight": 3,
  "stores": ["flipkart", "amazon"],
  "querySuffix": "under 599",
  "avoidTerms": ["smartphone", "iphone"]
}
```

- `id` — lowercase letters, digits, `-`, `_`; referenced as `categoryId` in
  `record_idea` and `excludeCategoryIds` in `get_next_category`.
- `weight` — positive number. Selection probability is `weight / totalWeight`
  among the categories not excluded for that pick.
- `stores` — store ids that must exist in the top-level `stores` map.
- `querySuffix` — appended to the search query when generated.
- `avoidTerms` — guidance for the agent; returned by `get_next_category`.

`get_next_category` skips the category of the most recent record by default
(`avoidLastCategory`, default `true`). This keeps the rotation varied.

## Turning search URLs into affiliate links

This repo builds **search/store URLs** from templates. If you have a tracked
affiliate link (EarnKaro, Amazon Associates, Impact, CJ, etc.), pass it as
`affiliateLink` to `record_idea` or `upload_short`. It is stored on the record
and used by `sync_bio_page` (preferred over the store search URL).

## Bio-link page data

`sync_bio_page` writes to `BIO_PRODUCTS_FILE` inside `BIO_REPO_DIR`
(default `products.json`). Each entry:

```json
{
  "id": "V12",
  "code": "V12",
  "title": "Minimal ceramic lamp",
  "category": "Home Decor & Lighting",
  "store": "Amazon",
  "url": "https://...",
  "image": "https://... (optional)",
  "updatedAt": "2026-01-01T00:00:00.000Z"
}
```

The file is an array, newest first, capped at `maxItems` (default 100). Your
static page can render it and let viewers match the `#V12` code from the Short.

## Validation

Run `npm run doctor` after editing `project.config.json`. It reports missing
store references, invalid templates and other schema errors immediately.
