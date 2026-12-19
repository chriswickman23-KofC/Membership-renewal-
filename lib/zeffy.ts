import crypto from "node:crypto";
import { PENNY_PER_DAY, TIERS, type Tier } from "./config";
import { db, transaction } from "./db";
import { addYears } from "./format";
import { findMemberByEmail, getSetting, insertPayment, setSetting, type LineItem } from "./repo";

// Zeffy runs the membership form, charges cards, and handles auto-renewal and card
// updates. This module copies Zeffy membership payments into the local member list,
// either by pulling them with the API (syncFromZeffy) or from webhooks (applyZeffyPayment).
// API reference: https://www.zeffy.com/api/docs

const API_BASE = process.env.ZEFFY_API_BASE ?? "https://api.zeffy.com";

export const zeffyConfig = {
  formUrl: process.env.ZEFFY_FORM_URL ?? "",
  apiKey: process.env.ZEFFY_API_KEY ?? "",
  webhookSecret: process.env.ZEFFY_WEBHOOK_SECRET ?? "",
  /** Optional: only sync payments from this membership campaign. */
  campaignId: process.env.ZEFFY_MEMBERSHIP_CAMPAIGN_ID ?? "",
};

// ---------- Zeffy payment shape (subset of the Payment model we use) ----------

export interface ZeffyItem {
  id: string;
  type: "donation" | "ticket" | "additional_donation";
  amount: number; // cents
  rate_title: string | null;
}

export interface ZeffyPayment {
  id: string;
  created: number; // unix seconds
  amount: number; // cents
  currency: string;
  status: string;
  refund_status: "none" | "partial" | "full";
  description: string;
  campaign_id: string;
  campaign_category: string;
  payment_method: { type: string | null; brand: string | null; last4: string | null } | null;
  buyer: {
    email: string;
    first_name: string;
    last_name: string;
    address: { line1: string | null; city: string | null; state: string | null; postal_code: string | null } | null;
  };
  items: ZeffyItem[];
  recurring: {
    is_recurring: boolean;
    status: string;
    current_period_end: number; // unix seconds
  } | null;
}

// ---------- Matching Zeffy rates to our levels ----------

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/\s+/g, " ").trim();

/** Finds the level whose zeffyOptions name appears in the Zeffy option title. */
function matchTier(title: string | null): Tier | undefined {
  const t = norm(title);
  // Try the longest names first so a title can't match a shorter, more general name by accident.
  const names = TIERS.flatMap((tier) => tier.zeffyOptions.map((name) => ({ tier, name: norm(name) })));
  return names.sort((a, b) => b.name.length - a.name.length).find((n) => t.includes(n.name))?.tier;
}

function isPenny(item: ZeffyItem): boolean {
  return norm(item.rate_title).includes("penny");
}

export type ApplyResult = "added" | "duplicate" | "skipped";

/**
 * Records one Zeffy payment and creates or updates the member it belongs to.
 * Safe to call more than once for the same payment.
 */
export function applyZeffyPayment(p: ZeffyPayment): { result: ApplyResult; reason?: string } {
  if (p.campaign_category !== "membership") return { result: "skipped", reason: "not a membership payment" };
  if (zeffyConfig.campaignId && p.campaign_id !== zeffyConfig.campaignId) return { result: "skipped", reason: "other campaign" };
  if (p.status !== "succeeded") return { result: "skipped", reason: `status ${p.status}` };
  if (p.refund_status === "full") return { result: "skipped", reason: "refunded" };

  const exists = db().prepare("SELECT 1 FROM payments WHERE provider = 'zeffy' AND provider_ref = ?").get(p.id);
  if (exists) return { result: "duplicate" };

  const email = p.buyer.email?.trim().toLowerCase();
  if (!email) return { result: "skipped", reason: "no buyer email" };

  const items: LineItem[] = [];
  let tier: Tier | undefined;
  let penny = false;
  for (const item of p.items) {
    if (isPenny(item)) {
      penny = true;
      items.push({ fund: "PENNY", description: item.rate_title ?? PENNY_PER_DAY.name, amountCents: item.amount });
    } else if (item.type === "ticket") {
      tier ??= matchTier(item.rate_title);
      items.push({ fund: "MEMBERSHIP", description: item.rate_title ?? "Membership", amountCents: item.amount });
    }
    // Zeffy tips and additional donations aren't council revenue, so they're left out.
  }
  if (!tier) return { result: "skipped", reason: `no membership level matches "${p.items.map((i) => i.rate_title).join(", ")}"` };

  const paidAt = new Date(p.created * 1000).toISOString();
  const recurring = p.recurring?.is_recurring ? p.recurring : null;
  const autoRenew = !!recurring && recurring.status === "active";
  const a = p.buyer.address;
  const now = new Date().toISOString();

  transaction(() => {
    const member = findMemberByEmail(email);
    let expires: string;
    if (recurring?.current_period_end) {
      expires = new Date(recurring.current_period_end * 1000).toISOString();
    } else {
      // One-time payment: one year from payment, or added on to a membership that's still running.
      const current = member && member.status !== "cancelled" && member.expires_at > paidAt ? member.expires_at : paidAt;
      expires = addYears(current, 1);
    }
    if (member && member.expires_at > expires) expires = member.expires_at;

    let memberId: number;
    let kind: "new_membership" | "renewal";
    if (member) {
      db()
        .prepare(
          `UPDATE members SET first_name=?, last_name=?, address=COALESCE(?, address), city=COALESCE(?, city),
             state=COALESCE(?, state), zip=COALESCE(?, zip), tier=?, status=?, auto_renew=?, penny_per_day=?,
             card_brand=?, card_last4=?, expires_at=?, updated_at=? WHERE id=?`,
        )
        .run(
          p.buyer.first_name, p.buyer.last_name, a?.line1 ?? null, a?.city ?? null, a?.state ?? null, a?.postal_code ?? null,
          tier.id, expires > now ? "active" : member.status, autoRenew ? 1 : 0, penny ? 1 : 0,
          p.payment_method?.brand ?? null, p.payment_method?.last4 ?? null, expires, now, member.id,
        );
      memberId = member.id;
      kind = "renewal";
    } else {
      const r = db()
        .prepare(
          `INSERT INTO members (first_name, last_name, email, address, city, state, zip, tier, status, auto_renew,
             penny_per_day, card_brand, card_last4, joined_at, expires_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          p.buyer.first_name, p.buyer.last_name, email, a?.line1 ?? null, a?.city ?? null, a?.state ?? null,
          a?.postal_code ?? null, tier.id, expires > now ? "active" : "expired", autoRenew ? 1 : 0, penny ? 1 : 0,
          p.payment_method?.brand ?? null, p.payment_method?.last4 ?? null, paidAt, expires, now, now,
        );
      memberId = Number(r.lastInsertRowid);
      kind = "new_membership";
    }

    insertPayment({
      memberId, name: `${p.buyer.first_name} ${p.buyer.last_name}`.trim(), email, kind, status: "succeeded",
      provider: "zeffy", providerRef: p.id, failureReason: null,
      cardBrand: p.payment_method?.brand ?? null, cardLast4: p.payment_method?.last4 ?? null,
      items, createdAt: paidAt,
    });
  });

  return { result: "added" };
}

// ---------- Pulling payments with the API ----------

export interface SyncResult {
  added: number;
  duplicates: number;
  skipped: string[];
}

const LAST_SYNC_KEY = "zeffy_last_synced_created";

async function zeffyGet(path: string, params: Record<string, string>): Promise<unknown> {
  const url = new URL(path, API_BASE);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${zeffyConfig.apiKey}` }, cache: "no-store" });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(`Zeffy API ${res.status}: ${body?.error?.message ?? res.statusText}`);
  }
  return res.json();
}

/** Copies new succeeded Zeffy payments into the member list. */
export async function syncFromZeffy(): Promise<SyncResult> {
  if (!zeffyConfig.apiKey) throw new Error("ZEFFY_API_KEY is not set.");
  const since = Number(getSetting(LAST_SYNC_KEY) ?? 0);

  const payments: ZeffyPayment[] = [];
  let cursor: string | undefined;
  do {
    const params: Record<string, string> = { status: "succeeded", limit: "100" };
    if (since) params["created[gte]"] = String(since);
    if (zeffyConfig.campaignId) params.campaign = zeffyConfig.campaignId;
    if (cursor) params.starting_after = cursor;
    const page = (await zeffyGet("/api/v1/payments", params)) as { data: ZeffyPayment[]; has_more: boolean; next_cursor: string | null };
    payments.push(...page.data);
    cursor = page.has_more && page.next_cursor ? page.next_cursor : undefined;
  } while (cursor);

  // Oldest first, so renewals extend memberships in order.
  payments.sort((a, b) => a.created - b.created);
  const result: SyncResult = { added: 0, duplicates: 0, skipped: [] };
  for (const p of payments) {
    const r = applyZeffyPayment(p);
    if (r.result === "added") result.added++;
    else if (r.result === "duplicate") result.duplicates++;
    else if (p.campaign_category === "membership") result.skipped.push(`${p.buyer.email}: ${r.reason}`);
  }
  if (payments.length) setSetting(LAST_SYNC_KEY, String(payments[payments.length - 1].created));
  setSetting("zeffy_last_sync_at", new Date().toISOString());
  return result;
}

// ---------- Webhooks ----------

const SIGNATURE_TOLERANCE_SECONDS = 5 * 60;

/** Checks the `Zeffy-Signature: t=<unix>,v1=<hex>` header against the raw body. */
export function verifyZeffySignature(rawBody: string, header: string | null, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (!zeffyConfig.webhookSecret || !header) return false;
  const parts = Object.fromEntries(header.split(",").map((kv) => kv.trim().split("=", 2) as [string, string]));
  const t = Number(parts.t);
  const sig = parts.v1;
  if (!t || !sig || Math.abs(nowSeconds - t) > SIGNATURE_TOLERANCE_SECONDS) return false;
  const expected = crypto.createHmac("sha256", zeffyConfig.webhookSecret).update(`${t}.${rawBody}`).digest("hex");
  return sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}
