// Formatting and small helpers shared by the pages.

import { toast } from "./toast";

export function fmtClock(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function fmtSeconds(seconds: number | null | undefined) {
  if (seconds == null) return "";
  if (seconds < 60) return `${seconds.toFixed(1)} s`;
  const m = Math.floor(seconds / 60);
  return `${m} min ${Math.round(seconds % 60)} s`;
}

export function fmtNumber(n: number | string | null | undefined) {
  return n == null ? "–" : Number(n).toLocaleString();
}

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
export function relTime(iso: string) {
  const then = new Date(iso).getTime();
  const diff = (then - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 45) return "just now";
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 86400 * 7) return rtf.format(Math.round(diff / 86400), "day");
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function fullTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  });
}

const langNames = new Intl.DisplayNames(["en"], { type: "language" });
export function languageName(code: string | null | undefined) {
  if (!code) return "";
  try {
    return langNames.of(code) || code;
  } catch {
    return code;
  }
}

export function debounce<A extends unknown[]>(
  fn: (...args: A) => void,
  ms = 250,
) {
  let t: ReturnType<typeof setTimeout>;
  return (...args: A) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export async function copyText(text: string, label = "Copied") {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${label}: ${text.length > 40 ? text.slice(0, 40) + "…" : text}`, {
      timeout: 2500,
    });
  } catch {
    toast("Could not copy to the clipboard.", { type: "error" });
  }
}

/** Initials for the account avatar, from an email or a name. */
export function initials(text: string | null | undefined) {
  const parts = String(text || "")
    .split(/[\s@._-]+/)
    .filter(Boolean);
  if (!parts.length) return "A";
  return (parts[0][0] + (parts.length > 1 ? parts[1][0] : "")).toUpperCase();
}
