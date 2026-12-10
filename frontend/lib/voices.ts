// Voice catalog (designed + library) and the voice picker request.
// The library and its preview files come from GET /v1/catalog/voices. Designed voices belong to Voice design,
// which is hidden this round (decision D2): their code stays, behind the catalog's voice_design flag.
// The voice list is components/VoiceBrowser.tsx; the picker dialog is components/VoicePicker.tsx.

import { useSyncExternalStore } from "react";
import { api } from "./api";
import { emit } from "./bus";
import { SUPPORTS } from "./config";
import { orgPath } from "./org";
import { isEnabled } from "./catalog";
import { stopAll } from "./player";
import { store } from "./store";
import { toast, errorToast } from "./toast";
import { confirmDialog } from "./dialogs";
import { languageName } from "./format";

export type Voice = {
  id: string;
  name: string;
  designed: boolean;
  type: string;
  classic: boolean;
  description: string;
  lang: string;
  accent: string;
  gender: string;
  pitch: string;
  persona: string;
  context: string;
  model: string;
  expires: string | null;
  sample: string | null;
};

export type Family = { name: string; variants: Voice[]; primary: Voice };

/** Tabs to offer: "Your voices" only when Voice design is available. */
export const voiceTabs = () =>
  isEnabled("voice_design") ? ["designed", "library"] : ["library"];

const state: {
  designed: Voice[] | null; // array of normalized voices
  library: Voice[] | null;
  designedError: any;
  libraryError: any;
  pending: { library?: Promise<Voice[]> | null };
} = {
  designed: null,
  library: null,
  designedError: null,
  libraryError: null,
  pending: {},
};

export function normalize(v: any): Voice {
  const designed = v.type === "prompted" || v.type === "replicated";
  return {
    id: v.id,
    name: v.display_name || v.name || v.id,
    designed,
    type: v.type,
    classic: v.collection
      ? v.collection === "classic"
      : !designed && !String(v.id).includes("-"),
    description: designed
      ? v.prompted?.input ||
        (v.type === "replicated" ? "Replicated from an audio sample." : "")
      : v.description || "",
    lang: v.language_code || "",
    accent: v.accent || "",
    gender: v.gender || "",
    pitch: v.pitch || "",
    persona: v.persona || "",
    context: v.context || "",
    model: (v.model || "").replace("models/", ""),
    expires: v.expire_time || null,
    sample: v.sample_url || null,
  };
}

export function getDesigned() {
  return state.designed;
}

// ---------------------------------------------------------------------------
// Voice families: variants of one design share a base name ("Ember 1", "Ember 2"...).
// One variant is the primary (shown by default); the choice is saved in this browser.

const PRIMARY_KEY = "primaryVoices";
export const familyKey = (name: string) =>
  String(name)
    .replace(/\s+\d+$/, "")
    .trim() || String(name);
export const variantNo = (name: string) =>
  Number(String(name).match(/\s(\d+)$/)?.[1] || 0);

export function getFamilies(): Family[] {
  const prefs = store.get<Record<string, string>>(PRIMARY_KEY, {});
  const map = new Map<string, Voice[]>();
  for (const v of state.designed || []) {
    const key = familyKey(v.name);
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(v);
  }
  return [...map].map(([name, variants]) => {
    variants.sort((a, b) => variantNo(a.name) - variantNo(b.name));
    return {
      name,
      variants,
      primary: variants.find((v) => v.id === prefs[name]) || variants[0],
    };
  });
}

export function setPrimary(family: string, id: string) {
  const prefs = store.get<Record<string, string>>(PRIMARY_KEY, {});
  prefs[family] = id;
  store.set(PRIMARY_KEY, prefs);
  emit("voices", { source: "designed" });
}
export function getLibrary() {
  return state.library;
}

/** Load errors, for the voice list's error panel. */
export function getLoadErrors() {
  return { designed: state.designedError, library: state.libraryError };
}

/** "Try again" on the library error panel. */
export function retryLibrary() {
  state.libraryError = null;
  return loadLibrary();
}

/**
 * Designed voices. Contract v0 has no endpoint for them yet, so this stays empty until Voice design is built
 * (as one job that returns 3 variants). Kept so the "Your voices" code keeps working behind the flag.
 */
export async function loadDesigned() {
  if (!state.designed) {
    state.designed = [];
    emit("voices", { source: "designed" });
  }
  return state.designed;
}

export async function loadLibrary(): Promise<Voice[]> {
  if (!SUPPORTS.voiceLibrary) return []; // no voice library endpoint yet: the Voices page shows it faded
  if (state.library) return state.library;
  if (state.pending.library) return state.pending.library;
  state.pending.library = api("/v1/catalog/voices")
    .then((d: any) => {
      state.library = (d.items as any[])
        .map(normalize)
        .sort(
          (a, b) =>
            Number(b.classic) - Number(a.classic) ||
            a.lang.localeCompare(b.lang) ||
            a.name.localeCompare(b.name, undefined, { numeric: true }),
        );
      state.libraryError = null;
      emit("voices", { source: "library" });
      return state.library;
    })
    .catch((err: any) => {
      state.libraryError = err;
      emit("voices", { source: "library", error: err });
      throw err;
    })
    .finally(() => {
      state.pending.library = null;
    });
  return state.pending.library;
}

/** Look up a voice by ID in either catalog. Case-insensitive for the classic names (e.g. "Kore"). */
export function findVoice(id: string | null | undefined): Voice | null {
  if (!id) return null;
  const lower = String(id).toLowerCase();
  return (
    (state.designed || []).find((v) => v.id === id) ||
    (state.library || []).find(
      (v) => v.id === id || v.id.toLowerCase() === lower,
    ) ||
    null
  );
}

/** The voice's name, or the ID when it is not in either catalog. */
export const voiceName = (id: string | null | undefined) =>
  findVoice(id)?.name || id;

/** "Ember" for one voice, "Host (Ember), Guest (Kore)" for a dialogue. */
export function describeVoices(voices: any[] | null | undefined) {
  if (!voices?.length) return "Unknown voice";
  if (voices.length === 1)
    return voiceName(voices[0].voice_id) || voices[0].speaker;
  return voices
    .map((v) => `${v.speaker} (${voiceName(v.voice_id)})`)
    .join(", ");
}

export function voiceMeta(v: Voice | null | undefined) {
  if (!v) return "";
  if (v.designed) {
    const bits = ["Designed voice"];
    if (v.lang) bits.push(languageName(v.lang));
    return bits.join(", ");
  }
  const bits = [v.accent || languageName(v.lang)];
  if (v.gender) bits.push(v.gender);
  if (v.persona) bits.push(v.persona.replace(/\s*\(.*\)$/, ""));
  return bits.filter(Boolean).join(", ");
}

/** Delete one or more designed voices (e.g. every variant of a family) after one confirmation. */
export async function deleteVoices(list: Voice[], label: string) {
  const many = list.length > 1;
  const ok = await confirmDialog({
    title: many
      ? `Delete "${label}" and all ${list.length} variants?`
      : `Delete "${label}"?`,
    text:
      "You won't be able to generate new speech with " +
      (many ? "these voices" : "this voice") +
      ". Clips you already made are kept.",
    ok: many ? "Delete all" : "Delete voice",
  });
  if (!ok) return false;
  let failed = 0;
  for (const v of list) {
    try {
      await api(orgPath(`/voices/${encodeURIComponent(v.id)}`), {
        method: "DELETE",
      }); // [BE] not in contract v0
      state.designed = (state.designed || []).filter((x) => x.id !== v.id);
    } catch (err) {
      failed++;
      errorToast(err);
    }
  }
  emit("voices", { source: "designed" });
  if (!failed) toast(`Deleted "${label}".`);
  return !failed;
}

export async function deleteVoice(v: Voice) {
  const ok = await confirmDialog({
    title: `Delete "${v.name}"?`,
    text: "The voice is removed from your library. Takes you already generated stay in the log, but you won't be able to generate new speech with this voice.",
    ok: "Delete voice",
  });
  if (!ok) return false;
  try {
    await api(orgPath(`/voices/${encodeURIComponent(v.id)}`), {
      method: "DELETE",
    }); // [BE] not in contract v0
    state.designed = (state.designed || []).filter((x) => x.id !== v.id);
    emit("voices", { source: "designed" });
    toast(`Deleted "${v.name}".`);
    return true;
  } catch (err) {
    errorToast(err);
    return false;
  }
}

/** Add a freshly designed voice to the local catalog without refetching. */
export function addDesigned(raw: any) {
  const v = normalize(raw);
  state.designed = [v, ...(state.designed || []).filter((x) => x.id !== v.id)];
  emit("voices", { source: "designed" });
  return v;
}

// ---------------------------------------------------------------------------
// Picker dialog: pickVoice() publishes a request that <VoicePicker/> renders.

export type PickRequest = {
  id: number;
  title: string;
  selectedId: string | null;
  initialTab: string;
  /** Close the picker with the chosen voice (or null). Only the first call counts. */
  resolve: (v: Voice | null) => void;
};

let pickRequest: PickRequest | null = null;
let pickSeq = 0;
const pickSubs = new Set<() => void>();
const setPickRequest = (req: PickRequest | null) => {
  pickRequest = req;
  pickSubs.forEach((fn) => fn());
};

/** Opens the voice picker. Resolves to the chosen voice, or null if dismissed. */
export function pickVoice({
  title = "Choose a voice",
  selectedId = null,
  tab,
}: {
  title?: string;
  selectedId?: string | null;
  tab?: string;
} = {}): Promise<Voice | null> {
  pickRequest?.resolve(null); // only one picker at a time
  return new Promise((resolve) => {
    let done = false;
    const req: PickRequest = {
      id: ++pickSeq,
      title,
      selectedId,
      initialTab: tab || (state.designed?.length ? "designed" : "library"),
      resolve: (v) => {
        if (done) return;
        done = true;
        stopAll();
        if (pickRequest === req) setPickRequest(null);
        resolve(v);
      },
    };
    setPickRequest(req);
  });
}

/** The open picker request, or null when the picker is closed. */
export function usePickRequest() {
  return useSyncExternalStore(
    (fn) => {
      pickSubs.add(fn);
      return () => pickSubs.delete(fn);
    },
    () => pickRequest,
    () => null,
  );
}
