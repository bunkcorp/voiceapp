import { z } from "zod/v4";

/** Public Monlam API host (self-host via MONLAM_API_BASE_URL). */
export const DEFAULT_MONLAM_API_BASE_URL = "https://api.monlam.ai";

/** Tibetan language code expected by Monlam `lang` form field. */
export const MONLAM_TIBETAN_LANG = "bo";

const monlamSttResponseSchema = z.object({
  success: z.boolean().optional(),
  id: z.string().optional(),
  file: z.string().optional(),
  output: z.string(),
  responseTime: z.number().optional(),
});

export class MonlamConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MonlamConfigError";
  }
}

export class MonlamApiError extends Error {
  status: number;
  details?: string;

  constructor(message: string, status: number, details?: string) {
    super(message);
    this.name = "MonlamApiError";
    this.status = status;
    this.details = details;
  }
}

export function getMonlamConfig() {
  const apiKey = (process.env.MONLAM_API_KEY ?? "").trim();
  const baseUrl = (
    process.env.MONLAM_API_BASE_URL?.trim() || DEFAULT_MONLAM_API_BASE_URL
  ).replace(/\/+$/, "");

  return {
    apiKey,
    baseUrl,
    configured: Boolean(apiKey),
  };
}

export function monlamMissingKeyMessage() {
  return (
    "Monlam cloud STT is not configured. Prefer TIBETAN_STT_URL / SELF_HOSTED_STT_URL " +
    "(see services/tibetan-stt), or optionally set MONLAM_API_KEY / MONLAM_API_BASE_URL."
  );
}

/**
 * Upload audio to Monlam hosted STT: POST /api/v1/stt/file
 * multipart fields: `file`, `lang` (use `bo` for Tibetan).
 * Response JSON includes `output` (transcript text).
 */
export async function transcribeAudioWithMonlam(input: {
  bytes: ArrayBuffer | Uint8Array | Buffer;
  filename: string;
  contentType?: string;
  lang?: string;
}): Promise<{ text: string; id?: string; responseTime?: number; file?: string }> {
  const { apiKey, baseUrl } = getMonlamConfig();

  if (!apiKey) {
    throw new MonlamConfigError(monlamMissingKeyMessage());
  }

  const lang = (input.lang ?? MONLAM_TIBETAN_LANG).trim() || MONLAM_TIBETAN_LANG;
  const contentType = input.contentType || "application/octet-stream";
  const bytes = Uint8Array.from(
    input.bytes instanceof Buffer
      ? input.bytes
      : input.bytes instanceof ArrayBuffer
        ? new Uint8Array(input.bytes)
        : input.bytes
  );

  const form = new FormData();
  form.set(
    "file",
    new Blob([bytes], { type: contentType }),
    input.filename || "audio.webm"
  );
  form.set("lang", lang);

  const url = `${baseUrl}/api/v1/stt/file`;
  let response: Response;

  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: form,
    });
  } catch (error) {
    throw new MonlamApiError(
      "Failed to reach Monlam STT API",
      502,
      error instanceof Error ? error.message : undefined
    );
  }

  const rawText = await response.text();
  let parsed: unknown = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText) as unknown;
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const detail =
      parsed &&
      typeof parsed === "object" &&
      "detail" in parsed &&
      typeof (parsed as { detail: unknown }).detail === "string"
        ? (parsed as { detail: string }).detail
        : rawText.slice(0, 400) || response.statusText;

    if (response.status === 401 || response.status === 403) {
      throw new MonlamApiError(
        "Monlam STT authentication failed. Check MONLAM_API_KEY permissions.",
        response.status,
        detail
      );
    }

    throw new MonlamApiError(
      "Monlam STT request failed",
      response.status >= 400 && response.status < 600 ? response.status : 502,
      detail
    );
  }

  const result = monlamSttResponseSchema.safeParse(parsed);
  if (!result.success) {
    throw new MonlamApiError(
      "Monlam STT returned an unexpected response",
      502,
      rawText.slice(0, 400)
    );
  }

  const text = result.data.output.trim();
  if (!text) {
    throw new MonlamApiError("Monlam STT returned empty transcript", 502);
  }

  return {
    text,
    id: result.data.id,
    responseTime: result.data.responseTime,
    file: result.data.file,
  };
}

const TIBETAN_SCRIPT = /[\u0F00-\u0FFF]/;

/** True when the text is mostly Tibetan script (skip translation). */
export function textLooksTibetan(text: string): boolean {
  const tibetan = text.match(TIBETAN_SCRIPT)?.length ?? 0;
  if (tibetan < 2) {
    return false;
  }
  const letters = text.match(/[A-Za-z\u0F00-\u0FFF]/g)?.length ?? 0;
  return letters > 0 && tibetan / letters >= 0.35;
}

async function monlamJson(
  path: string,
  body: unknown,
  label: string
): Promise<unknown> {
  const { apiKey, baseUrl } = getMonlamConfig();
  if (!apiKey) {
    throw new MonlamConfigError(
      "Monlam is not configured. Set MONLAM_API_KEY (and optionally MONLAM_API_BASE_URL)."
    );
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch (error) {
    throw new MonlamApiError(
      `Failed to reach Monlam ${label}`,
      502,
      error instanceof Error ? error.message : undefined
    );
  }

  const rawText = await response.text();
  let parsed: unknown = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText) as unknown;
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const detail =
      parsed &&
      typeof parsed === "object" &&
      "detail" in parsed &&
      typeof (parsed as { detail: unknown }).detail === "string"
        ? (parsed as { detail: string }).detail
        : rawText.slice(0, 400) || response.statusText;
    throw new MonlamApiError(
      `Monlam ${label} request failed`,
      response.status >= 400 && response.status < 600 ? response.status : 502,
      detail
    );
  }

  return parsed;
}

/**
 * English (or other) text → Tibetan via Monlam machine translation.
 * POST /api/v1/translation/mt { input, target: "bo" }
 */
export async function translateToTibetanWithMonlam(input: string): Promise<string> {
  const parsed = await monlamJson(
    "/api/v1/translation/mt",
    { input, target: "bo" },
    "translation"
  );
  const translation =
    parsed &&
    typeof parsed === "object" &&
    "translation" in parsed &&
    typeof (parsed as { translation: unknown }).translation === "string"
      ? (parsed as { translation: string }).translation.trim()
      : "";
  if (!translation) {
    throw new MonlamApiError("Monlam translation returned empty Tibetan text", 502);
  }
  return translation;
}

/**
 * Tibetan text → speech audio bytes.
 * POST /api/v1/tts/ { input } — `output` is an audio URL or base64 wav.
 */
export async function synthesizeTibetanWithMonlam(
  tibetanText: string
): Promise<{ bytes: Buffer; contentType: string }> {
  const parsed = await monlamJson("/api/v1/tts/", { input: tibetanText }, "TTS");
  const record =
    parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  const output =
    typeof record.output === "string"
      ? record.output
      : typeof record.audio === "string"
        ? record.audio
        : "";

  if (!output) {
    throw new MonlamApiError("Monlam TTS returned no audio", 502);
  }

  if (output.startsWith("http://") || output.startsWith("https://")) {
    let audioResponse: Response;
    try {
      audioResponse = await fetch(output);
    } catch (error) {
      throw new MonlamApiError(
        "Failed to download Monlam TTS audio",
        502,
        error instanceof Error ? error.message : undefined
      );
    }
    if (!audioResponse.ok) {
      throw new MonlamApiError(
        "Monlam TTS audio download failed",
        audioResponse.status
      );
    }
    const contentType = audioResponse.headers.get("content-type") || "audio/webm";
    return {
      bytes: Buffer.from(await audioResponse.arrayBuffer()),
      contentType,
    };
  }

  const cleaned = output.replace(/^data:audio\/[a-z0-9.+-]+;base64,/i, "");
  return {
    bytes: Buffer.from(cleaned, "base64"),
    contentType: "audio/wav",
  };
}
