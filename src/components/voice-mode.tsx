"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  getRecognitionCtor,
  speak,
  stopSpeaking,
  toSpeakable,
  type SpeechRecognitionLike,
} from "@/lib/speech";

type Phase = "listening" | "thinking" | "speaking" | "paused";

/** Splits off complete sentences from a growing text buffer. */
export function takeSentences(buffer: string, final: boolean): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  let rest = buffer;
  // A sentence ends with . ! ? : or a line break, followed by whitespace.
  const re = /^([\s\S]*?[.!?…:](?=\s)|[\s\S]*?\n)\s*/;
  for (;;) {
    const m = rest.match(re);
    if (!m || m[1].trim().length === 0) break;
    // Avoid splitting very short fragments like "z." or "1."
    if (m[1].trim().length < 12 && !m[1].includes("\n")) {
      const next = rest.slice(m[0].length).match(re);
      if (!next) break;
      sentences.push((m[0] + next[1]).trim());
      rest = rest.slice(m[0].length + next[0].length);
      continue;
    }
    sentences.push(m[1].trim());
    rest = rest.slice(m[0].length);
  }
  if (final && rest.trim()) {
    sentences.push(rest.trim());
    rest = "";
  }
  return { sentences, rest };
}

const LABEL: Record<Phase, string> = {
  listening: "Ich höre zu…",
  thinking: "Einen Moment…",
  speaking: "Jarvis spricht – tippen zum Unterbrechen",
  paused: "Pausiert – tippen zum Sprechen",
};

export function VoiceMode({
  onAsk,
  onStop,
  onClose,
}: {
  /** Sends a question in voice mode; streams the answer text via onDelta. */
  onAsk: (text: string, onDelta: (delta: string) => void) => Promise<void>;
  onStop: () => void;
  onClose: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("paused");
  const [transcript, setTranscript] = useState("");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const speechAbort = useRef<AbortController | null>(null);
  const closed = useRef(false);
  const silentTries = useRef(0);
  const listenRef = useRef<() => void>(() => {});

  const stopAll = useCallback(() => {
    speechAbort.current?.abort();
    stopSpeaking();
    const rec = recRef.current;
    recRef.current = null;
    if (rec) {
      rec.onend = null;
      rec.onresult = null;
      rec.onerror = null;
      try {
        if (rec.abort) rec.abort();
        else rec.stop();
      } catch {}
    }
  }, []);

  const respond = useCallback(
    async (question: string) => {
      setPhase("thinking");
      setAnswer("");
      const abort = new AbortController();
      speechAbort.current = abort;

      // Speak sentence by sentence while the answer is still streaming.
      const queue: string[] = [];
      let buffer = "";
      let streaming = true;
      let wake: (() => void) | null = null;
      const notify = () => {
        wake?.();
        wake = null;
      };

      const speaker = (async () => {
        for (;;) {
          if (abort.signal.aborted) return;
          const next = queue.shift();
          if (next) {
            setPhase("speaking");
            await speak(next, abort.signal);
            continue;
          }
          if (!streaming) return;
          await new Promise<void>((r) => (wake = r));
        }
      })();

      try {
        await onAsk(question, (delta) => {
          setAnswer((a) => a + delta);
          buffer += delta;
          const { sentences, rest } = takeSentences(buffer, false);
          buffer = rest;
          if (sentences.length) {
            queue.push(...sentences);
            notify();
          }
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Fehler");
      }
      const { sentences } = takeSentences(buffer, true);
      queue.push(...sentences);
      streaming = false;
      notify();
      await speaker;
      if (!closed.current && !abort.signal.aborted) listenRef.current();
    },
    [onAsk],
  );

  const listen = useCallback(() => {
    if (closed.current) return;
    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      setError("Spracherkennung wird von diesem Browser nicht unterstützt.");
      return;
    }
    stopAll();
    setError(null);
    // The last exchange stays visible until the user starts speaking again.
    const rec = new Ctor();
    rec.lang = "de-DE";
    rec.interimResults = true;
    rec.continuous = false;
    let finalText = "";
    let interim = "";
    rec.onresult = (e) => {
      if (!finalText && !interim) setAnswer("");
      finalText = "";
      interim = "";
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else interim += r[0].transcript;
      }
      setTranscript((finalText + interim).trim());
    };
    rec.onerror = (e) => {
      if (e?.error === "not-allowed" || e?.error === "service-not-allowed") {
        setError("Bitte erlaube den Zugriff aufs Mikrofon.");
        recRef.current = null;
        setPhase("paused");
      }
    };
    rec.onend = () => {
      if (recRef.current !== rec || closed.current) return;
      recRef.current = null;
      const said = (finalText || interim).trim();
      if (said) {
        silentTries.current = 0;
        setTranscript(said);
        void respond(said);
      } else if (++silentTries.current < 3) {
        listenRef.current(); // nothing heard yet, keep listening
      } else {
        silentTries.current = 0;
        setPhase("paused");
      }
    };
    recRef.current = rec;
    setPhase("listening");
    try {
      rec.start();
    } catch {
      setPhase("paused");
    }
  }, [respond, stopAll]);

  useEffect(() => {
    listenRef.current = listen;
  }, [listen]);

  // Start listening right away (the overlay is opened by a tap).
  useEffect(() => {
    closed.current = false;
    listenRef.current();
    return () => {
      closed.current = true;
      stopAll();
    };
  }, [stopAll]);

  function tapOrb() {
    if (phase === "speaking") {
      stopAll();
      listen();
    } else if (phase === "thinking") {
      speechAbort.current?.abort();
      onStop();
      setPhase("paused");
    } else if (phase === "listening") {
      recRef.current?.stop(); // finish now and send what was said
    } else {
      silentTries.current = 0;
      listen();
    }
  }

  function close() {
    closed.current = true;
    stopAll();
    onClose();
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-bg px-6 py-10"
      role="dialog"
      aria-modal="true"
      aria-label="Sprachmodus"
      data-testid="voice-mode"
    >
      <div className="flex w-full max-w-xl items-center justify-between">
        <span className="text-sm font-medium tracking-wide text-muted">Sprachmodus</span>
        <button
          type="button"
          onClick={close}
          className="rounded-full border border-border px-4 py-1.5 text-sm hover:bg-panel-2"
        >
          Beenden
        </button>
      </div>

      <button
        type="button"
        onClick={tapOrb}
        aria-label={LABEL[phase]}
        className="relative grid h-56 w-56 place-items-center rounded-full outline-none sm:h-64 sm:w-64"
      >
        <span className="pointer-events-none absolute inset-0 rounded-full bg-accent opacity-30 blur-3xl" />
        {phase === "listening" && <span className="orb-ring absolute inset-[-18px] rounded-full" />}
        <span
          className={`orb relative h-full w-full rounded-full ${
            phase === "listening" ? "orb-listening" : phase === "thinking" ? "orb-thinking" : ""
          } ${phase === "paused" ? "opacity-50" : ""}`}
          style={phase === "speaking" ? { animation: "orb-breathe 0.9s ease-in-out infinite" } : undefined}
        />
      </button>

      <div className="w-full max-w-xl space-y-3 text-center">
        <p className="text-base font-medium" aria-live="polite">
          {error ?? LABEL[phase]}
        </p>
        {transcript && <p className="text-lg">„{transcript}“</p>}
        {answer && (
          <p className="line-clamp-4 text-sm text-muted">{toSpeakable(answer)}</p>
        )}
      </div>
    </div>
  );
}
