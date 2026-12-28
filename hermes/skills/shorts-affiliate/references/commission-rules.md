# Commission Rules — Affiliate Partner Reference

The harness is partner-agnostic: the partner name, stores, URL templates, and category
weights come from `project.config.json`. This file explains how to keep the rotation
aligned with real commission rates.

## How the harness uses the config

- `affiliate` / partner field: informational name of your network (for example
  `earnkaro`, `amazon-associates`, or a custom network).
- `categories[].weight`: relative chance of being picked by `get_next_category`.
- `categories[].stores`: store ids allowed for that category; the first one is the
  primary store used for the sample link.
- `stores[].urlTemplate`: search URL with `{{query}}` (URL-encoded query) and/or
  `{{slug}}` (lowercased, hyphen-joined query).
- `avoidTerms`: products the category must not pick.

## Example rates (EarnKaro, India — verify in your network dashboard)

| Category | Typical stores | Typical rate | Weight idea |
|----------|----------------|--------------|-------------|
| Fashion & Accessories | Myntra, Flipkart | ~6.4%–11% | highest |
| Footwear & Streetwear | Ajio, Myntra | ~6.4%–11% | high |
| Home Decor & Lighting | Flipkart, Amazon | ~2.4%–4% | medium |
| Desk Setup & Organizers | Flipkart, Amazon | ~2.4%–4% | medium |
| Compact Gadgets | Flipkart, Amazon | ~2.4% cap | low |
| Smartphones / electronics | any | ~0%–0.8% | exclude via `avoidTerms` |

Rates change. Treat the table as a starting point and re-check your network before
changing weights or adding a store.

## Rules for updating commissions

1. **Prefer high-rate categories** with impulse-buy prices (festival/seasonal finds,
   under-999 and under-1499 products).
2. **Exclude near-zero categories** with `avoidTerms` instead of deleting the category,
   unless you never want it picked.
3. **Do not hardcode links or stores in `src/`.** Add a store template in
   `project.config.json` and list its id in the categories that may use it.
4. **Converted links are per product.** The idea record carries the product and search
   query; the user (or Hermes) supplies the final affiliate link in `upload_short` or
   `record_idea`. The harness builds store search links only, never fake tracking URLs.
5. **Keep the disclosure.** `channel.disclosure` is appended to every upload
   description. Update the wording if your network requires a specific disclosure.
6. **Review on data.** Use `sync_youtube_stats` results and the bio-page click/order
   numbers from your network before changing any weight.
