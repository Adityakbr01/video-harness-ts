# Niche Playbooks — Shorts Affiliate

Reference for Hermes when choosing a product, writing the Short, and reviewing results.
The values below match the example in `project.config.example.json`; your real weights
and categories live in your own `project.config.json`.

## Core rules

- Platform: YouTube Shorts, 9:16 vertical, 10–15 seconds.
- One product per Short. One hook in the first 2 seconds. One text overlay.
- Never generate text, fake logos, prices, or extra products in the footage.
- Leave clean negative space for the overlay and captions.
- **Shorts links are not clickable.** Always point viewers to the channel bio using
  the video code (for example `V12`) and the `bioCtaTemplate` from config.
- Respect `avoidTerms` on the category (for example: no phones in `gadgets`).
- Do not repeat a product that appears in the recent 25 records;
  `record_idea` will reject duplicates.

## Category rotation (example)

| id | label | weight | stores | querySuffix |
|----|-------|--------|--------|-------------|
| `fashion` | Fashion & Accessories | 4 | myntra, flipkart | under 999 |
| `footwear` | Footwear & Streetwear | 3 | myntra, flipkart | under 1499 |
| `home` | Home Decor & Lighting | 3 | flipkart, amazon | aesthetic |
| `desk` | Desk Setup & Organizers | 2 | flipkart, amazon | organizer |
| `gadgets` | Compact Everyday Gadgets | 1 | flipkart, amazon | gadget (avoid: smartphone, iphone, phone) |

Higher weight = picked more often. `get_next_category` does the weighted pick and
avoids repeating the last category. Change weights in `project.config.json`, not in code.

## Short structure

1. **0–2 s hook** — show the result or a problem the product solves. Use an overlay
   of 3–5 words from the product idea.
2. **2–10 s product** — one clean studio shot and one real-life context shot. Show
   scale, material, and the main benefit.
3. **10–13 s CTA** — "Full link is in my channel bio — look for `V12`." The code must
   match the record id returned by `record_idea`.

## Review loop

After `sync_youtube_stats`, compare views and likes per category. When the critic
guard opens (enough uploads and days), update this playbook:

- Raise the weight of categories with above-average views, likes, or clicks.
- Lower or drop categories with repeated low results.
- Add newly tested `avoidTerms` or `querySuffix` hints for better store searches.
- Keep every change small so you can attribute the result.
