# Telegram Cheat Sheet (Everyday Messages)

Everything below works directly from the **Telegram app on your phone** once your bot is running.

> **Do not panic if `/help` looks huge!**
> Hermes's built-in `/help` lists **60 developer/system commands**. You do **NOT** need to memorize any of them. Just type normal, everyday messages in plain English (or Hinglish) — like **`menu`**, **`today's idea`**, or **`show my keys`**!

---

## 1. Start Here / Quick Menu

Send any of these simple messages anytime:

- `menu` — see what your bot can help you do right now
- `status` — check if everything is connected and ready
- `show my recent videos` — see your last 25 video ideas and uploads with their short codes (like `#V1`, `#V2`)
- `show details for V1` — view everything saved for a specific video

---

## 2. Daily Video Idea & Script

- **Get today's full video idea (safe — does NOT upload anything):**
  > `today's idea`
  *(Or ask in more detail: "Pick today's category, find one real non-duplicate product, save the idea, and send me the short code, title, description, 12-second vertical script, and AI video prompt.")*
- **Check what category is next:**
  > `what category is next?`
- **Check if you already used a product:**
  > `did I already use "minimal ceramic lamp"?`
- **Save a preference so the bot remembers it:**
  > `remember: keep all video hooks under 2 seconds and avoid showing prices on screen`

---

## 3. Upload an MP4 From Your Phone

1. Send your finished **9:16 vertical `.mp4`** video directly to your bot in Telegram (as a video or file).
2. Add this caption (or reply to it):
   > `check this video for #V1 and upload it as private`
3. Your bot automatically checks the video size/duration, checks for duplicates, adds your `#V1` bio CTA + disclosure, and uploads it safely as **private** first.
4. When you've reviewed it and want it live:
   > `publish #V1 and update my bio link page`

*(Tip: Links inside YouTube Shorts descriptions and comments aren't clickable, so always send viewers to your channel bio using the `#V1` short code.)*

---

## 4. YouTube Stats & Recovery

- **Get a performance summary:**
  > `sync my youtube stats and tell me what's working best`
- **Check your channel overview:**
  > `show my channel stats`
- **Check if anything is stuck or failed:**
  > `show pending operations`
- **Fix an upload that timed out or looks uncertain:**
  > `I checked YouTube Studio — mark V3 as uploaded with ID <YOUTUBE_ID>`
  *(Or if it never appeared on YouTube Studio: `mark V3 back as idea`)*
- **Check if it's safe to tweak your playbook / category weights:**
  > `am I eligible to update my strategy yet?`

---

## 5. API Keys (View, Add, Update, Delete)

You can manage your keys right from Telegram. Works for:
- **Groq:** `GROQ_API_KEY_1` to `GROQ_API_KEY_4`
- **Gemini:** `GEMINI_API_KEY_1` to `GEMINI_API_KEY_4`
- **OpenRouter:** `OPENROUTER_API_KEY_1` to `OPENROUTER_API_KEY_4`
- **YouTube:** `YT_CLIENT_ID`, `YT_CLIENT_SECRET`, `YT_REFRESH_TOKEN`
- **Telegram:** `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`
- **Amazon tags:** `AMAZON_IN_TAG`, `AMAZON_US_TAG`
- **Bio-Link:** `BIO_REPO_DIR`, `BIO_PRODUCTS_FILE`, `BIO_GIT_REMOTE`, `BIO_GIT_BRANCH`

Copy-paste prompts:

- **List key statuses (safe — never prints the actual secrets):**
  > `show my keys`
- **Add or update a key:**
  > `set AMAZON_IN_TAG to yourtag-21`
  > `update GROQ_API_KEY_2 to <paste-key-here>`
- **Delete / clear a key:**
  > `delete AMAZON_US_TAG`
  > `clear OPENROUTER_API_KEY_4`

> **Important Security Reminder:**
> Whenever you paste a real API key or secret into Telegram, **delete that message immediately** after the bot confirms it was saved. For changing many keys at once, prefer running `npm run setup` or `npm run import:env` — see [ENV_MANAGEMENT.md](ENV_MANAGEMENT.md).

*(Safety lock: changing or deleting `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, or `YT_REFRESH_TOKEN` asks you to confirm first so a typo won't lock you out.)*

---

## 6. Categories, Stores & Settings

- **View your current setup:**
  > `show my categories, stores, and settings`
- **Add a category:**
  > `add category fitness labeled "Fitness Gear" with weight 20 and store amazon_in`
- **Update or turn off a category:**
  > `disable category beauty`
  > `set weight of tech category to 40`
- **Delete a category:**
  > `delete category fitness`
- **Add a store:**
  > `add store my_shop with link https://example.com/search?q={{query}}`
- **Change default settings:**
  > `set dedupWindow to 30`
  > `set default privacy to private`

---

## 7. The Only 5 Built-In Slash Commands You Actually Need

You can ignore the other 55 commands in `/help`. These 5 cover almost everything:

| Command | When to Use It |
| --- | --- |
| `/new` | Start a fresh chat (your saved memory stays intact) |
| `/stop` | Immediately stop a task that is running or stuck |
| `/status` | Check if the bot, model, and session are healthy |
| `/model` | View or switch which AI model is answering you |
| `/reload mcp` | Reload your video tools after an update (no VPS restart needed) |

*(Your automatic schedules — daily idea, daily stats, and weekly check — already run in the background and message you right here in Telegram.)*
