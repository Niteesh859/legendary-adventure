"use client";

// A voice slot button (avatar + name + meta) (= voices.fillVoiceSlot). Follows the 'voices' event.

import { useReducer } from "react";
import { useOn } from "@/lib/bus";
import { findVoice, getDesigned, getLibrary, voiceMeta } from "@/lib/voices";
import { cx } from "./ui";
import VoiceAvatar from "./VoiceAvatar";

export default function VoiceSlot({
  voiceId,
  placeholder = "Choose a voice",
  compact = false,
  onClick,
  id,
  "aria-describedby": describedBy,
}: {
  voiceId: string | null | undefined;
  placeholder?: string;
  compact?: boolean;
  onClick?: () => void;
  id?: string;
  "aria-describedby"?: string;
}) {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useOn("voices", rerender);

  const v = findVoice(voiceId);
  const name = v ? v.name : voiceId || placeholder;
  const catalogsLoaded = getDesigned() && getLibrary();
  const meta = v
    ? voiceMeta(v)
    : !voiceId
      ? "Designed or library voice"
      : catalogsLoaded
        ? "Not found in your voices or the library. Choose another."
        : "Loading voice details…";

  return (
    <button
      type="button"
      className={cx("voice-slot", compact && "compact", !voiceId && "empty")}
      id={id}
      aria-describedby={describedBy}
      aria-label={voiceId ? `Voice: ${name}. Change voice` : placeholder}
      onClick={onClick}
    >
      {voiceId ? (
        <VoiceAvatar
          id={voiceId}
          designed={v?.designed ?? String(voiceId).startsWith("voice_")}
          size={compact ? "sm" : undefined}
        />
      ) : (
        <span
          className={`avatar ${compact ? "sm" : ""}`}
          style={{ background: "var(--line-2)" }}
        />
      )}
      <span className="who">
        <strong>{name}</strong>
        <span>{meta}</span>
      </span>
      <span className="change">{voiceId ? "Change" : "Choose"}</span>
    </button>
  );
}
