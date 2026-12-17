import { Redis } from "@upstash/redis";

const redis = Redis.fromEnv();

function getTelegramTargets() {
  const raw = process.env.TELEGRAM_TARGETS_JSON;
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const valid = parsed.filter((item) => item && item.token && item.chatId);
        if (valid.length > 0) return valid;
      }
    } catch (err) {
      console.error("Invalid TELEGRAM_TARGETS_JSON:", err);
    }
  }

  if (process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) {
    return [
      {
        key: "admin1",
        token: process.env.TELEGRAM_BOT_TOKEN,
        chatId: process.env.TELEGRAM_CHAT_ID
      }
    ];
  }

  return [];
}

function getTokenForSession(session) {
  const targets = getTelegramTargets();
  if (
    session &&
    session.targetIndex !== undefined &&
    targets[session.targetIndex]?.token
  ) {
    return targets[session.targetIndex].token;
  }
  return targets[0]?.token || process.env.TELEGRAM_BOT_TOKEN;
}

async function telegramApi(token, method, payload) {
  if (!token) return null;
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  return res.json();
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed." });
  }

  try {
    const callbackQuery = req.body?.callback_query;
    if (!callbackQuery?.data) {
      return res.status(200).json({ ok: true });
    }

    const parts = String(callbackQuery.data).split(":");
    const stage = parts[0]; // "pin" or "otp"
    const decision = parts[1]; // "approve" or "reject"
    const sessionId = parts.slice(2).join(":");

    const session = await redis.get(`session:${sessionId}`);
    const botToken = getTokenForSession(session);

    if (!session) {
      await telegramApi(botToken, "answerCallbackQuery", {
        callback_query_id: callbackQuery.id,
        text: "Session expired or not found.",
        show_alert: true
      });
      return res.status(200).json({ ok: true });
    }

    const statusValue = decision === "approve" ? "approved" : "rejected";

    // Update Redis first so the frontend unblocks immediately
    await redis.set(
      `session:${sessionId}`,
      {
        ...session,
        ...(stage === "pin" ? { pinStatus: statusValue } : {}),
        ...(stage === "otp" ? { otpStatus: statusValue } : {}),
        updatedAt: Date.now()
      },
      { ex: 300 }
    );

    await telegramApi(botToken, "answerCallbackQuery", {
      callback_query_id: callbackQuery.id,
      text: `${stage.toUpperCase()} ${statusValue.toUpperCase()}`
    });

    const originalText = callbackQuery.message?.text || "";
    const marker =
      decision === "approve"
        ? `\n\n✅ ${stage.toUpperCase()} APPROVED`
        : `\n\n❌ ${stage.toUpperCase()} REJECTED`;

    if (callbackQuery.message?.chat?.id && callbackQuery.message?.message_id) {
      await telegramApi(botToken, "editMessageText", {
        chat_id: callbackQuery.message.chat.id,
        message_id: callbackQuery.message.message_id,
        text:
          originalText.includes("APPROVED") || originalText.includes("REJECTED")
            ? originalText
            : `${originalText}${marker}`
      });
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("API /api/webhook error:", err);
    return res.status(500).json({ error: err.message || "Webhook error." });
  }
}
