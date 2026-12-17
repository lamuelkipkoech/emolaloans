import { Redis } from "@upstash/redis";

const redis = Redis.fromEnv();

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");

  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed. Use GET." });
  }

  try {
    const sessionId = String(req.query?.sessionId || "").trim();
    if (!sessionId) {
      return res.status(400).json({ error: "sessionId is required." });
    }

    const session = await redis.get(`session:${sessionId}`);
    if (!session) {
      return res.status(404).json({ ok: false, status: "expired" });
    }

    return res.status(200).json({
      ok: true,
      sessionId,
      pinStatus: session.pinStatus || "pending",
      otpStatus: session.otpStatus || "pending"
    });
  } catch (err) {
    console.error("API /api/status error:", err);
    return res.status(500).json({ error: err.message || "Internal server error." });
  }
}
