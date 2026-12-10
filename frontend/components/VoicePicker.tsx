"use client";

// The voice picker dialog (#picker). pickVoice() in lib/voices.ts opens it; Studio mounts it once.
// Closing it in any way (pick, Close, Esc, backdrop, a link inside) stops playback and resolves the request.

import { usePickRequest } from "@/lib/voices";
import { Dialog } from "./ui";
import VoiceBrowser from "./VoiceBrowser";

export default function VoicePicker() {
  const req = usePickRequest();
  return (
    <Dialog
      id="picker"
      labelledBy="picker-title"
      open={Boolean(req)}
      onClose={() => req?.resolve(null)}
    >
      <div className="dialog-inner">
        <div className="dialog-head">
          <h2 id="picker-title">{req?.title || "Choose a voice"}</h2>
          <button
            className="btn btn-icon btn-quiet"
            data-close=""
            aria-label="Close"
          >
            <svg>
              <use href="#i-x" />
            </svg>
          </button>
        </div>
        <div className="dialog-body" id="picker-body">
          {req ? (
            // A fresh list for every request, as the original mounted a new browser each time.
            <VoiceBrowser
              key={req.id}
              mode="pick"
              selectedId={req.selectedId}
              initialTab={req.initialTab}
              onPick={(v) => req.resolve(v)}
              onNavigate={() => req.resolve(null)}
            />
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
