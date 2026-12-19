# Membership & Donations — Knights of Columbus Council 11136

A membership site with annual dues paid through **[Zeffy](https://www.zeffy.com)**, a member list and admin
dashboard, and links for donations to **VKCCI** and **KOVAR** on their own websites.

Built with Next.js 16 and SQLite (Node's built-in `node:sqlite`, so no native dependencies). Requires Node 22.13+.

## Run it

```bash
npm install
cp .env.example .env.local   # then fill in the values
npm run dev
```

- Public site: http://localhost:3000
- Staff admin: http://localhost:3000/admin (password = `ADMIN_PASSWORD`)

Data is stored in `data/membership.db`. Override the folder with `DATA_DIR`.

## How payments work

Zeffy handles all card payments. The site never sees card numbers.

- **Joining:** `/join` shows the council's Zeffy membership form (`ZEFFY_FORM_URL`). Members pay, choose yearly
  auto-renewal, and add Penny per Knight per Day there.
- **Renewals and card updates:** Zeffy charges yearly renewals to the saved card. Members update their card or turn off
  auto-renewal in their Zeffy account (link in their Zeffy receipt email).
- **Member list:** Zeffy membership payments are copied into the local member list in two ways:
  - **Sync from Zeffy** button on the admin dashboard, or the daily scheduled call below (uses `ZEFFY_API_KEY`).
  - **Webhook** at `/api/zeffy/webhook` for instant updates once the site is online (uses `ZEFFY_WEBHOOK_SECRET`).
    Each delivery's `Zeffy-Signature` is checked, and the same payment is never recorded twice.
- **Cash and check:** staff record these on a member's admin page.

### Setting up Zeffy (one time)

1. Create the council's Zeffy account and a **membership form** with yearly memberships.
2. Name the form's options so they contain the level names in `lib/config.ts`, for example
   **"Individual Membership"** ($50) and **"25 and Under"** ($32), plus an add-on whose name contains
   **"Penny"** ($3.65). The sync uses these names to set each member's level and Penny status; payments it
   can't match are listed as "skipped" on the dashboard.
3. In the form's **Share → Embed** options, copy the form's embed URL into `ZEFFY_FORM_URL`.
4. Under **Settings → Integrations**, create an API key (shown once) and put it in `ZEFFY_API_KEY`.
5. Optional: set `ZEFFY_MEMBERSHIP_CAMPAIGN_ID` to that form's ID so only its payments are imported.
6. Once the site is online: under **Settings → Integrations → Webhook**, add
   `https://<your site>/api/zeffy/webhook` and put the signing secret in `ZEFFY_WEBHOOK_SECRET`.

### Member statuses

- A membership with auto-renew becomes `past_due` when its expiry passes and Zeffy's renewal payment hasn't arrived,
  then `expired` after a 14-day grace period (`RENEWAL_GRACE_DAYS`).
- A membership without auto-renew expires on its expiry date.
- Run the sync and status update daily from any scheduler:
  ```bash
  curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://your-site/api/cron/renewals
  ```

## What else is included

- **Donations:** VKCCI and KOVAR each have a "Donate on the … website" button that opens their donation page in a
  new tab. Council number **11136** (`COUNCIL_NUMBER` in `lib/config.ts`) is filled in automatically on KOVAR's
  GiveDirect form; VKCCI's CardPointe page can't be prefilled, so donors are told to enter it in the "Member #" field.
- **Admin dashboard:** member counts by status, revenue for dues and Penny per Knight (year to date and all time),
  memberships expiring in the next 30 days, and recent payments.
- **Members:** search and filter; each member's page shows their level, expiry, Penny status, and payment history,
  and lets staff record cash or check payments, cancel, and keep notes.
- **CSV exports** for members and payments.

## Configuration

Edit `lib/config.ts` for membership levels and prices, Penny per Knight per Day, the VKCCI and KOVAR links, and the
grace period. Set the organization name with `ORG_NAME`.

## Not built yet
- Email reminders for memberships without auto-renew (the dashboard lists who to remind).
- Production hosting.
