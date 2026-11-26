import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, isValidSessionToken } from "@/lib/server/auth";
import { clientIp, rateLimit } from "@/lib/server/rateLimit";
import {
  MonlamApiError,
  MonlamConfigError,
  getMonlamConfig,
  synthesizeTibetanWithMonlam,
  textLooksTibetan,
  translateToTibetanWithMonlam,
} from "@/lib/server/monlam";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_CHARS = 2000;

function jsonError(error: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error, ...extra }, { status, headers: NO_STORE });
}

/** GET: whether Monlam Tibetan speech is configured (never exposes keys). */
export async function GET(request: NextRequest) {
  if (!isValidSessionToken(request.cookies.get(SESSION_COOKIE)?.value)) {
    return jsonError("Unauthorized", 401);
  }

  const { configured, baseUrl } = getMonlamConfig();
  return NextResponse.json(
    {
      configured,
      baseUrl: configured ? baseUrl : undefined,
      message: configured
        ? undefined
        : "Set MONLAM_API_KEY to speak replies in Tibetan.",
    },
    { headers: NO_STORE }
  );
}

/**
 * POST JSON `{ text }`.
 * English replies are translated to Tibetan, then spoken with Monlam TTS.
 * Text that is already Tibetan is spoken as-is.
 * Response body is audio bytes.
 */
export async function POST(request: NextRequest) {
  if (!isValidSessionToken(request.cookies.get(SESSION_COOKIE)?.value)) {
    return jsonError("Unauthorized", 401);
  }

  const limited = rateLimit(`tibetan-tts:${clientIp(request)}`, 20, 60_000);
  if (!limited.ok) {
    return jsonError("Too many Tibetan speech requests. Try again shortly.", 429, {
      retryAfterSeconds: limited.retryAfterSeconds,
    });
  }

  if (!getMonlamConfig().configured) {
    return jsonError("Set MONLAM_API_KEY to speak replies in Tibetan.", 503, {
      code: "tibetan_tts_not_configured",
    });
  }

  let text = "";
  try {
    const body = (await request.json()) as { text?: unknown };
    text = typeof body.text === "string" ? body.text.trim() : "";
  } catch {
    return jsonError("Expected JSON body { text }", 400);
  }

  if (!text) {
    return jsonError("Missing text", 400);
  }
  if (text.length > MAX_CHARS) {
    text = text.slice(0, MAX_CHARS);
  }

  try {
    const tibetan = textLooksTibetan(text)
      ? text
      : await translateToTibetanWithMonlam(text);
    const audio = await synthesizeTibetanWithMonlam(tibetan);
    return new NextResponse(new Uint8Array(audio.bytes), {
      status: 200,
      headers: {
        ...NO_STORE,
        "Content-Type": audio.contentType,
        "X-Tibetan-Text": encodeURIComponent(tibetan),
      },
    });
  } catch (error) {
    if (error instanceof MonlamConfigError) {
      return jsonError(error.message, 503, { code: "tibetan_tts_not_configured" });
    }
    if (error instanceof MonlamApiError) {
      return jsonError(error.message, error.status >= 400 ? error.status : 502, {
        details: error.details,
      });
    }
    return jsonError("Tibetan speech failed", 500);
  }
}
