"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
};

function getRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function Composer({
  onSend,
  onStop,
  busy,
}: {
  onSend: (text: string) => void;
  onStop: () => void;
  busy: boolean;
}) {
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const [canListen, setCanListen] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    // Feature detection must run on the client only.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCanListen(getRecognitionCtor() !== null);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  function submit() {
    const value = text.trim();
    if (!value || busy) return;
    onSend(value);
    setText("");
    recRef.current?.stop();
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  }

  function toggleMic() {
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const Ctor = getRecognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "de-DE";
    rec.interimResults = true;
    rec.continuous = false;
    const base = text ? `${text.trimEnd()} ` : "";
    rec.onresult = (e) => {
      let transcript = "";
      for (let i = 0; i < e.results.length; i++) transcript += e.results[i][0].transcript;
      setText(base + transcript);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  }

  return (
    <div className="safe-bottom border-t border-border bg-bg/90 px-3 pt-3 backdrop-blur sm:px-6">
      <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-2xl border border-border bg-panel p-2 shadow-lg focus-within:border-accent/60">
        {canListen && (
          <button
            type="button"
            onClick={toggleMic}
            title={listening ? "Aufnahme stoppen" : "Spracheingabe"}
            aria-label={listening ? "Aufnahme stoppen" : "Spracheingabe"}
            className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl transition ${
              listening ? "animate-pulse bg-danger/20 text-danger" : "text-muted hover:bg-panel-2 hover:text-text"
            }`}
          >
            🎤
          </button>
        )}
        <textarea
          ref={ref}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
          placeholder={listening ? "Ich höre zu…" : "Frag Jarvis etwas…"}
          aria-label="Nachricht"
          className="max-h-56 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 outline-none placeholder:text-muted"
        />
        {busy ? (
          <button
            type="button"
            onClick={onStop}
            aria-label="Antwort stoppen"
            title="Stoppen"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-panel-2 text-text transition hover:bg-border"
          >
            ■
          </button>
        ) : (
          <button
            type="button"
            onClick={submit}
            disabled={!text.trim()}
            aria-label="Senden"
            title="Senden (Enter)"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent font-bold text-[#0b1020] transition hover:brightness-110 disabled:opacity-40"
          >
            ↑
          </button>
        )}
      </div>
      <p className="mx-auto mt-2 max-w-3xl text-center text-[11px] text-muted">
        Jarvis kann Fehler machen. Wichtige Informationen bitte prüfen.
      </p>
    </div>
  );
}
