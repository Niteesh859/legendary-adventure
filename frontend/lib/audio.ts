// Sound effects and Music rules for the UI (docs/plans/phase-8-sfx-music.md, API contract): the page copy, the
// prompt limits and price from the catalog, the request body, the estimate line and the job's clip.
// Pure module with no imports, so `pnpm test` can load it directly.

export type AudioKind = "sfx" | "music";

export type AudioPage = {
  /** The route (/sfx, /music) and the element ids. */
  kind: AudioKind;
  /** The backend's service name: music is "bgm". */
  service: "sfx" | "bgm";
  title: string;
  /** The clip's title in the library. */
  clip: string;
  /** Where the clip is cut, when the catalog does not say. */
  seconds: number;
  /** "Sound effects are …" / "Music is …". */
  plural: boolean;
};

export const AUDIO_PAGES: Record<AudioKind, AudioPage> = {
  sfx: {
    kind: "sfx",
    service: "sfx",
    title: "Sound effects",
    clip: "Sound effect",
    seconds: 30,
    plural: true,
  },
  music: {
    kind: "music",
    service: "bgm",
    title: "Music",
    clip: "Music",
    seconds: 45,
    plural: false,
  },
};

export type AudioLimits = {
  /** Credits per minute of the clip, an integer string ("2200"). */
  creditsPerUnit: string;
  prompt: { min: number; max: number };
  /** The longest clip, in ms. */
  maxOutputMs: number;
};

const count = (value: unknown, fallback: number) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
};

/** The limits of the catalog's model for this page, or null when there is none (the page is then unavailable). */
export function audioLimits(
  model: any,
  page: AudioPage = AUDIO_PAGES.sfx,
): AudioLimits | null {
  if (!model || !/^\d+$/.test(String(model.credits_per_unit ?? "")))
    return null;
  const l = model.limits || {};
  return {
    creditsPerUnit: String(model.credits_per_unit),
    prompt: { min: count(l.prompt?.min, 3), max: count(l.prompt?.max, 1000) },
    maxOutputMs: count(l.max_output_ms, page.seconds * 1000),
  };
}

/** Characters as the server counts them: code points of the trimmed text. */
export const promptLength = (text: string) => [...String(text).trim()].length;

const n = (value: number) => value.toLocaleString();

/** What is wrong with the prompt, or null when it can be sent. */
export function promptProblem(
  prompt: string,
  limits: AudioLimits,
): string | null {
  const len = promptLength(prompt);
  if (!len) return "Describe what you want to hear.";
  if (len < limits.prompt.min)
    return `Describe it in at least ${n(limits.prompt.min)} characters (now ${n(len)}).`;
  if (len > limits.prompt.max)
    return `Keep it to ${n(limits.prompt.max)} characters or fewer (now ${n(len)}).`;
  return null;
}

/** The estimate and job body for POST estimates and POST jobs (without max_authorized_credits). */
export function audioRequest(
  service: AudioPage["service"],
  prompt: string,
  projectId: string | null,
) {
  return {
    service,
    prompt: prompt.trim(),
    ...(projectId ? { project_id: projectId } : {}),
  };
}

/** An integer credit amount ("1100", "-200", 1100) as a bigint, or null when it is not one. */
const toCredits = (value: unknown): bigint | null => {
  if (typeof value === "bigint") return value;
  if (typeof value === "number")
    return Number.isInteger(value) ? BigInt(value) : null;
  const s = String(value ?? "").trim();
  return /^-?\d+$/.test(s) ? BigInt(s) : null;
};
/** Credits with thousands separators; a negative amount keeps its sign ("-2,100"). */
const credits = (value: unknown) => {
  const c = toCredits(value);
  return c == null ? String(value ?? "") : c.toLocaleString();
};
const secs = (ms: number) => `${Math.round(ms / 1000)} s`;

/** The estimate the page reads: the hold, the most a job can cost and the price per minute. */
export type AudioEstimate = {
  /** The hold reserved at the start: the price of max_output_ms. */
  estimated_credits?: unknown;
  /** The most a job can ever cost (the provider's longest clip); sent as max_authorized_credits. */
  maximum_credits?: unknown;
  credits_per_minute?: unknown;
  /** The held length, in ms. */
  max_output_ms?: unknown;
  /** The longest clip the provider can return, in ms. */
  provider_max_output_ms?: unknown;
};

/**
 * "Reserves 1,100 credits for 30 s. Longer clips are charged 2,200 credits/min, up to 13,200." From the server's
 * estimate when there is one, else the catalog's price alone (the frontend does no price maths).
 */
export function audioEstimateLine(
  limits: AudioLimits,
  est?: AudioEstimate | null,
): string {
  const perMin = credits(est?.credits_per_minute ?? limits.creditsPerUnit);
  if (est?.estimated_credits == null)
    return `Charged ${perMin} credits/min of the clip.`;
  const ms = count(est.max_output_ms, limits.maxOutputMs);
  const upTo =
    est.maximum_credits != null
      ? `, up to ${credits(est.maximum_credits)}`
      : "";
  return `Reserves ${credits(est.estimated_credits)} credits for ${secs(ms)}. Longer clips are charged ${perMin} credits/min${upTo}.`;
}

/** True when the balance cannot cover the hold (estimated_credits). Unknown balance or hold: not short. */
export function shortOfCredits(available: unknown, hold: unknown): boolean {
  const a = toCredits(available);
  const h = toCredits(hold);
  if (a == null || h == null || h < BigInt(0)) return false;
  return a < h;
}

/** "Not enough credits. This needs 1,100 to start, you have -200." */
export const shortText = (hold: unknown, available: unknown) =>
  `Not enough credits. This needs ${credits(hold)} to start, you have ${credits(available)}.`;

/**
 * For a finished sfx or bgm job charged more than its hold: "This clip came out longer than the 30 s reserved,
 * so 550 more credits were charged." Null otherwise (a smaller charge is told as before).
 */
export function overageText(
  job: { reserved_credits?: unknown; charged_credits?: unknown },
  holdMs: number,
): string | null {
  const reserved = toCredits(job.reserved_credits);
  const charged = toCredits(job.charged_credits);
  if (reserved == null || charged == null || charged <= reserved) return null;
  return `This clip came out longer than the ${secs(holdMs)} reserved, so ${credits(charged - reserved)} more credits were charged.`;
}

/** True when the balance is below zero (an extra charge the org could not cover). */
export function balanceNegative(available: unknown): boolean {
  const a = toCredits(available);
  return a != null && a < BigInt(0);
}

const SERVICE_CLIPS: Record<string, string> = {
  sfx: AUDIO_PAGES.sfx.clip,
  bgm: AUDIO_PAGES.music.clip,
};

/**
 * What the credit balance's tooltip adds about extra-length charges and a balance below zero, one sentence per
 * item; empty when there is nothing to say. `balance` is GET /credits/balance: { available, reserved,
 * last_overage: null | { job_id, service, credits, created_at } }.
 */
export function balanceNotes(
  balance: { available?: unknown; last_overage?: any } | null | undefined,
): string[] {
  if (!balance) return [];
  const notes: string[] = [];
  const o = balance.last_overage;
  if (o && toCredits(o.credits) != null) {
    const clip = SERVICE_CLIPS[o.service] ?? "Sound effect or Music";
    notes.push(
      `A ${clip} clip came out longer than reserved, so ${credits(o.credits)} more credits were charged.`,
    );
  }
  if (balanceNegative(balance.available))
    notes.push("Your balance is below zero; top up to keep generating.");
  return notes;
}

export const AUDIO_PAUSED =
  "Sound effects and Music are temporarily unavailable. Try again in 15 minutes or contact your admin.";

/** 503 PROVIDER_UNAVAILABLE for sfx or bgm: the backend's message when it sent one, else AUDIO_PAUSED. */
export function audioPausedText(err: { message?: unknown } | null | undefined) {
  const message = String(err?.message ?? "").trim();
  return message && !/^Request failed with status \d+\.?$/.test(message)
    ? message
    : AUDIO_PAUSED;
}

/** The job's clip: its asset_id when the API returns one, else the asset in the list made by this job. */
export function jobClip(
  job: { id: string; asset_id?: string | null },
  items: { id: string; job_id: string | null }[],
): string | null {
  if (job.asset_id) return job.asset_id;
  return items.find((a) => a.job_id === job.id)?.id ?? null;
}
