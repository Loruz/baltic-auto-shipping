import { receiveKycWebhook } from "@/server/kyc-webhook";

// Plan §4.2 step 2. An unknown session still gets 200, so the provider doesn't retry it forever.
export async function POST(request: Request) {
  const outcome = await receiveKycWebhook(await request.text(), request.headers);
  if (outcome === "bad_signature") {
    return Response.json({ error: "bad signature" }, { status: 400 });
  }
  return Response.json({ ok: true, outcome });
}
