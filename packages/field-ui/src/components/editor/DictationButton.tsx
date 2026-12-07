import { useEffect, useRef, useState } from "react";
import { Button } from "@core/shared-ui";
import { m } from "../../i18n";

/**
 * Dictation for the notes field (#491): one tap speaks a note instead of
 * typing it, which is the whole point of a phone in the field.
 *
 * The Web Speech API (`SpeechRecognition`, `webkitSpeechRecognition` on
 * Chrome/Safari) is a browser capability, not a permission the app owns:
 * the button renders nothing at all where the browser has no recogniser,
 * so an unsupported browser never shows a dead control. One utterance per
 * tap (`continuous: false`, final results only) — predictable, and the
 * inspector taps again for the next sentence. A denied microphone just
 * stops listening; the button goes back to idle.
 *
 * The recogniser is read off `window` at tap time (not import time), so
 * tests can install a fake.
 */
type SpeechRecognitionCtor = new () => {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function recognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as Record<string, unknown>;
  const ctor = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as SpeechRecognitionCtor | undefined;
  return typeof ctor === "function" ? ctor : null;
}

export function dictationSupported(): boolean {
  return recognitionCtor() !== null;
}

export function DictationButton({ onDictated, disabled }: {
  onDictated: (text: string) => void;
  disabled?: boolean;
}) {
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<InstanceType<SpeechRecognitionCtor> | null>(null);

  useEffect(() => () => recognitionRef.current?.stop(), []);

  if (!dictationSupported()) return null;

  const start = () => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    const recognition = new Ctor();
    recognition.lang = typeof navigator !== "undefined" && navigator.language ? navigator.language : "en-US";
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results)
        .map((r) => r[0]?.transcript ?? "")
        .join(" ")
        .trim();
      if (transcript) onDictated(transcript);
    };
    recognition.onerror = () => {
      recognitionRef.current = null;
      setListening(false);
    };
    recognition.onend = () => {
      recognitionRef.current = null;
      setListening(false);
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch {
      recognitionRef.current = null;
      setListening(false);
    }
  };

  const stop = () => {
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    setListening(false);
  };

  return (
    <Button
      variant="secondary"
      size="sm"
      className="min-h-11 touch-manipulation"
      data-testid="notes-dictate-trigger"
      aria-pressed={listening}
      disabled={disabled}
      onClick={() => (listening ? stop() : start())}
    >
      {listening ? m.editor_notes_dictating() : m.editor_notes_dictate()}
    </Button>
  );
}
