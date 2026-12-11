"use client";

import { useSyncExternalStore } from "react";
import { on, emit } from "@/lib/bus";
import { canExportMp3 } from "@/lib/config";
import { toast } from "@/lib/toast";

let converting: string | null = null;
const subscribe = (notify: () => void) => on("mp3-conversion", notify);
const getConversion = () => converting;
const getServerConversion = () => null;

export default function Mp3DownloadButton({
  assetId,
  filename,
}: {
  assetId: string;
  filename: string;
}) {
  const active = useSyncExternalStore(
    subscribe,
    getConversion,
    getServerConversion,
  );
  if (!canExportMp3()) return null;

  async function convert() {
    if (converting !== null || !canExportMp3()) return;
    converting = assetId;
    emit("mp3-conversion");
    try {
      const { downloadMp3 } = await import("@/lib/mp3");
      await downloadMp3(assetId, filename);
    } catch {
      toast("MP3 export failed. You can still download the original WAV.");
    } finally {
      converting = null;
      emit("mp3-conversion");
    }
  }

  return (
    <button
      type="button"
      className="btn btn-sm btn-quiet"
      title="Download MP3"
      disabled={active !== null}
      onClick={convert}
    >
      {active === assetId ? "Converting…" : "MP3"}
    </button>
  );
}
