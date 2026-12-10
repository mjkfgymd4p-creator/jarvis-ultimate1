"use client";

// Speech recognition (browser) and speech output: natural ElevenLabs voice via
// /api/tts when configured on the server, otherwise the best German browser voice.

export type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  abort?(): void;
  onresult:
    | ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void)
    | null;
  onend: (() => void) | null;
  onerror: ((e?: { error?: string }) => void) | null;
};

export function getRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Removes Markdown, links and emojis so text reads naturally. */
export function toSpeakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " (Codeblock) ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[*_`#>|~]/g, "")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

let cachedVoice: SpeechSynthesisVoice | null | undefined;

function pickGermanVoice(): SpeechSynthesisVoice | null {
  if (cachedVoice !== undefined && cachedVoice !== null) return cachedVoice;
  const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith("de"));
  // Prefer natural/neural/online voices.
  const score = (v: SpeechSynthesisVoice) =>
    (/natural|neural|online|premium|enhanced/i.test(v.name) ? 4 : 0) +
    (/google/i.test(v.name) ? 2 : 0) +
    (/anna|petra|helena|katja|conrad|markus/i.test(v.name) ? 1 : 0) +
    (v.localService ? 0 : 1);
  voices.sort((a, b) => score(b) - score(a));
  cachedVoice = voices[0] ?? null;
  return cachedVoice;
}

let ttsAvailable: Promise<boolean> | null = null;

/** Whether the server offers natural voice output (ElevenLabs). */
export function naturalVoiceAvailable(): Promise<boolean> {
  if (!ttsAvailable) {
    ttsAvailable = fetch("/api/tts", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { enabled: false }))
      .then((d: { enabled?: boolean }) => d.enabled === true)
      .catch(() => false);
  }
  return ttsAvailable;
}

let currentAudio: HTMLAudioElement | null = null;

export function stopSpeaking() {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
}

function speakWithBrowser(text: string, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window) || !text) return resolve();
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "de-DE";
    const voice = pickGermanVoice();
    if (voice) u.voice = voice;
    u.rate = 1.02;
    // Chrome sometimes never fires onend for long texts; a timer guards it.
    const guard = setTimeout(resolve, Math.max(4000, text.length * 120));
    const done = () => {
      clearTimeout(guard);
      resolve();
    };
    u.onend = done;
    u.onerror = done;
    signal?.addEventListener("abort", () => {
      window.speechSynthesis.cancel();
      done();
    });
    window.speechSynthesis.speak(u);
  });
}

/** Speaks text; resolves when finished or aborted. */
export async function speak(rawText: string, signal?: AbortSignal): Promise<void> {
  const text = toSpeakable(rawText).slice(0, 4500);
  if (!text || signal?.aborted) return;
  stopSpeaking();

  if (await naturalVoiceAvailable()) {
    try {
      const res = await fetch("/api/tts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
        signal,
      });
      if (res.ok) {
        const url = URL.createObjectURL(await res.blob());
        const audio = new Audio(url);
        currentAudio = audio;
        await new Promise<void>((resolve) => {
          const done = () => {
            URL.revokeObjectURL(url);
            if (currentAudio === audio) currentAudio = null;
            resolve();
          };
          audio.onended = done;
          audio.onerror = done;
          signal?.addEventListener("abort", () => {
            audio.pause();
            done();
          });
          audio.play().catch(done);
        });
        return;
      }
    } catch {
      if (signal?.aborted) return;
    }
  }
  await speakWithBrowser(text, signal);
}
