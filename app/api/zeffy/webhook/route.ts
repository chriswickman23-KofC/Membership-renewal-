import { applyZeffyPayment, verifyZeffySignature, type ZeffyPayment } from "@/lib/zeffy";

/**
 * Zeffy webhook endpoint. In Zeffy, go to Settings → Integrations → Webhook, add
 * https://<your site>/api/zeffy/webhook, and put the signing secret in ZEFFY_WEBHOOK_SECRET.
 */
export async function POST(req: Request) {
  const rawBody = await req.text();
  if (!verifyZeffySignature(rawBody, req.headers.get("zeffy-signature"))) {
    return new Response("Invalid signature", { status: 401 });
  }

  let event: { id: string; type: string; data: ZeffyPayment };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  // payment.completed is the only event that changes memberships; acknowledge the rest.
  if (event.type !== "payment.completed") return Response.json({ received: true, ignored: event.type });

  const r = applyZeffyPayment(event.data);
  return Response.json({ received: true, ...r });
}
