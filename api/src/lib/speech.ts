import { azureCredential } from "./azure.js";
import { env } from "./config.js";
import type { Lang } from "../rules/engine.js";

// Text to speech with Nigerian English neural voices. Pidgin text is read by the same voice.
export const VOICES: Record<Lang, string> = { en: "en-NG-EzinneNeural", pcm: "en-NG-EzinneNeural" };
const FORMAT = "audio-24khz-48kbitrate-mono-mp3";
const BITRATE = 48_000;

export interface Tts {
  synthesize(text: string, lang: Lang): Promise<{ audio: Buffer; durationMs: number }>;
}

const escapeXml = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);

export function ssml(text: string, lang: Lang): string {
  const rate = lang === "pcm" ? "-5%" : "-3%";
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-NG"><voice name="${VOICES[lang]}"><prosody rate="${rate}">${escapeXml(text)}</prosody></voice></speak>`;
}

class AzureTts implements Tts {
  async synthesize(text: string, lang: Lang) {
    const token = await azureCredential().getToken("https://cognitiveservices.azure.com/.default");
    if (!token) throw new Error("no speech token");
    const res = await fetch(`https://${env.speechRegion}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: "POST",
      headers: {
        Authorization: `Bearer aad#${env.speechResourceId}#${token.token}`,
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": FORMAT,
        "User-Agent": "kabinet",
      },
      body: ssml(text, lang),
    });
    if (!res.ok) throw new Error(`speech HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const audio = Buffer.from(await res.arrayBuffer());
    return { audio, durationMs: Math.round((audio.length * 8 * 1000) / BITRATE) };
  }
}

let tts: Tts | undefined;
export function speech(): Tts {
  tts ??= new AzureTts();
  return tts;
}
export function setTts(t: Tts): void {
  tts = t;
}

// Speech to text for diary notes and voice commands: Azure Speech short audio (up to 60 s, WAV).
export interface Stt {
  transcribe(audio: Buffer, contentType: string, lang: Lang): Promise<string>;
}

class AzureStt implements Stt {
  async transcribe(audio: Buffer, contentType: string, _lang: Lang) {
    const token = await azureCredential().getToken("https://cognitiveservices.azure.com/.default");
    if (!token) throw new Error("no speech token");
    // Pidgin is recognised with the Nigerian English model: there is no separate Pidgin model.
    const res = await fetch(`https://${env.speechRegion}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=en-NG&format=simple&profanity=raw`, {
      method: "POST",
      headers: { Authorization: `Bearer aad#${env.speechResourceId}#${token.token}`, "Content-Type": contentType, Accept: "application/json" },
      body: new Uint8Array(audio),
    });
    if (!res.ok) throw new Error(`speech HTTP ${res.status}`);
    const j = (await res.json()) as { RecognitionStatus?: string; DisplayText?: string };
    return j.RecognitionStatus === "Success" ? (j.DisplayText ?? "") : "";
  }
}

let stt: Stt | undefined;
export function speechToText(): Stt {
  stt ??= new AzureStt();
  return stt;
}
export function setStt(s: Stt): void {
  stt = s;
}
