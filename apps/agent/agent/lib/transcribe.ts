import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { transcribe } from "ai";

const run = promisify(execFile);

const META_ASR_URL = process.env.META_ASR_URL ?? "https://api.meta.ai/v1/asr/transcribe";
const META_ASR_MODEL = process.env.ASR_MODEL ?? "muse-voice-transcribe-1.0";
const GATEWAY_ASR_MODEL = process.env.GATEWAY_ASR_MODEL ?? "openai/gpt-transcribe";
/** Idiomas que Meta prioriza al transcribir (por nombre en inglés, como pide su API). */
const LANGUAGE_BIAS = (process.env.ASR_LANGUAGES ?? "Spanish,English").split(",").map((s) => s.trim()).filter(Boolean);

export type Transcription = { text: string; provider: "meta" | "gateway" };

/**
 * Transcribe una nota de voz de Telegram (OGG/Opus).
 * 1) Meta Muse Voice Transcribe: requiere WAV mono 16-bit a 24 kHz, así que se convierte con ffmpeg.
 * 2) Si Meta falla o no hay key, AI Gateway (acepta OGG directo).
 */
export async function transcribeVoiceNote(audio: Uint8Array, signal?: AbortSignal): Promise<Transcription> {
  const errors: string[] = [];
  if (process.env.MODEL_API_KEY) {
    try {
      return { text: await transcribeWithMeta(audio, signal), provider: "meta" };
    } catch (error) {
      errors.push(`meta: ${messageOf(error)}`);
    }
  }
  if (process.env.AI_GATEWAY_API_KEY) {
    try {
      const { text } = await transcribe({ model: GATEWAY_ASR_MODEL, audio, abortSignal: signal });
      return { text: text.trim(), provider: "gateway" };
    } catch (error) {
      errors.push(`gateway: ${messageOf(error)}`);
    }
  }
  throw new Error(errors.length > 0 ? errors.join(" | ") : "No transcription provider configured (MODEL_API_KEY or AI_GATEWAY_API_KEY).");
}

async function transcribeWithMeta(audio: Uint8Array, signal?: AbortSignal): Promise<string> {
  const wav = await toWav(audio);
  const form = new FormData();
  form.append(
    "request",
    new Blob([JSON.stringify({ model: META_ASR_MODEL, audioEncoding: "WAV", mode: "PUSH_TO_TALK", languageBias: LANGUAGE_BIAS })], {
      type: "application/json",
    }),
  );
  form.append("audio", new Blob([wav], { type: "audio/wav" }), "voice.wav");

  const response = await fetch(META_ASR_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.MODEL_API_KEY}`, Accept: "application/json" },
    body: form,
    signal: signal ?? AbortSignal.timeout(45_000),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`HTTP ${response.status} ${body.slice(0, 300)}`);
  }
  const json = (await response.json()) as { transcript?: string };
  const text = (json.transcript ?? "").trim();
  if (!text) throw new Error("empty transcript");
  return text;
}

/** OGG/Opus -> WAV mono PCM 16-bit 24 kHz (formato que exige Meta). Archivos temporales: WAV necesita salida seekable. */
async function toWav(audio: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const dir = await mkdtemp(join(tmpdir(), "voice-"));
  const input = join(dir, "in.ogg");
  const output = join(dir, "out.wav");
  try {
    await writeFile(input, audio);
    await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", input, "-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", "-map_metadata", "-1", output], {
      timeout: 30_000,
    });
    return new Uint8Array(await readFile(output));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
