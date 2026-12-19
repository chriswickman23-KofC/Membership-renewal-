import crypto from "node:crypto";
import { updateMemberStatuses } from "@/lib/renewals";
import { syncFromZeffy, zeffyConfig } from "@/lib/zeffy";

/** Call daily from a scheduler: POST with `Authorization: Bearer $CRON_SECRET`. Syncs Zeffy, then updates statuses. */
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const ok =
    !!secret &&
    given.length === secret.length &&
    crypto.timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  if (!ok) return new Response("Unauthorized", { status: 401 });

  let sync: unknown = "skipped: ZEFFY_API_KEY not set";
  if (zeffyConfig.apiKey) {
    try {
      sync = await syncFromZeffy();
    } catch (err) {
      sync = { error: err instanceof Error ? err.message : String(err) };
    }
  }
  return Response.json({ sync, statuses: updateMemberStatuses() });
}
