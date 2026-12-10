"use client";

// Design page: create a voice from a text description.
// Hidden this round (decision D2): the page shows "not available" unless the catalog enables voice_design.
// When it is built it will submit one job that returns 3 variants, priced from the estimate.

import { useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { emit, useOn } from "@/lib/bus";
import { errorText } from "@/lib/api";
import { isEnabled } from "@/lib/catalog";
import { toast } from "@/lib/toast";
import { languageName } from "@/lib/format";
import {
  addDesigned,
  familyKey,
  getFamilies,
  loadDesigned,
  loadLibrary,
  pickVoice,
  setPrimary,
  variantNo,
  type Voice,
} from "@/lib/voices";
import { Icon, cx } from "../ui";
import Player from "../Player";
import VoiceSlot from "../VoiceSlot";

const IDEAS = [
  {
    label: "Late-night radio host",
    gender: "female",
    lang: "en-US",
    desc: "A woman in her early 40s hosting a late-night jazz radio show. Low, smoky and velvety voice with a slight rasp. Slow, unhurried pacing with long, comfortable pauses. Intimate and a little amused, as if sharing a secret with one listener. General American accent.",
  },
  {
    label: "Upbeat product explainer",
    gender: "male",
    lang: "en-US",
    desc: "A friendly man in his late 20s narrating a product explainer video. Bright, clear mid-pitched voice with a natural smile in it. Brisk but easy-to-follow pacing, crisp consonants, genuinely enthusiastic without sounding salesy. Neutral American accent.",
  },
  {
    label: "Storytelling grandmother",
    gender: "female",
    lang: "en-IN",
    desc: "A grandmother in her 70s telling bedtime stories. Soft, warm and slightly fragile voice with gentle breathiness. Slow and rhythmic, lingering on important words, full of affection and quiet wonder. Indian English accent.",
  },
  {
    label: "Hard-boiled detective",
    gender: "male",
    lang: "en-US",
    desc: "A weary male private detective in his late 50s. Deep, gravelly voice with chest resonance and a hint of vocal fry. Slow, deliberate, clipped sentences. Dry, cynical and quietly intimidating, never theatrical. Mid-Atlantic American accent.",
  },
  {
    label: "Calm meditation guide",
    gender: "",
    lang: "en-GB",
    desc: "A meditation guide with a soft, airy and perfectly even voice. Very slow pacing with breath-length pauses between phrases. Soothing, patient and grounded, never sleepy. Gentle southern British accent.",
  },
  {
    label: "Cricket commentator",
    gender: "male",
    lang: "en-IN",
    desc: "An energetic male cricket commentator in his 30s. Strong, projecting voice that rises sharply with excitement. Rapid-fire delivery during big moments, then quick, knowing asides. Infectious passion. Indian English accent.",
  },
  {
    label: "Hindi ad narrator",
    gender: "female",
    lang: "hi-IN",
    desc: "A confident Hindi-speaking woman in her 30s for a premium brand advertisement. Rich, polished mid-low voice. Measured pacing, warm and reassuring, with a sophisticated urban Delhi tone.",
  },
];

const COMMON_LANGS = [
  "en-US",
  "en-GB",
  "en-IN",
  "en-AU",
  "hi-IN",
  "bn-IN",
  "ta-IN",
  "te-IN",
  "mr-IN",
  "es-ES",
  "es-419",
  "pt-BR",
  "fr-FR",
  "de-DE",
  "it-IT",
  "nl-NL",
  "ja-JP",
  "ko-KR",
  "cmn-CN",
  "ar-EG",
  "ru-RU",
  "tr-TR",
  "id-ID",
  "vi-VN",
  "th-TH",
  "pl-PL",
];

const GENDERS: [string, string][] = [
  ["", "Any"],
  ["female", "Female"],
  ["male", "Male"],
];

const NO_BASE = "None. Start from scratch";
const VARIANTS = 3;

const sortLangs = (codes: string[]) =>
  [...codes].sort((a, b) => languageName(a).localeCompare(languageName(b)));

/** One designed voice. Contract v0 has no Voice design job yet, so this refuses until it is built. */
async function designOne(): Promise<any> {
  throw new Error("Voice design is not available yet.");
}

function GhostWave({ n = 18 }: { n?: number }) {
  return (
    <div className="ghost-wave" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <i
          key={i}
          style={{
            height: `${18 + Math.round(40 * Math.abs(Math.sin(i * 0.7)))}px`,
            animationDelay: `${(i % 9) * 0.08}s`,
          }}
        />
      ))}
    </div>
  );
}

/** Seconds since `started`, ticking once a second. */
function Elapsed({ started }: { started: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  // eslint-disable-next-line react-hooks/purity -- the clock is the point of this component
  return <span>{`${Math.round((Date.now() - started) / 1000)} s`}</span>;
}

type Take = { v: Voice; res: any };
type Result =
  | { kind: "empty" }
  | { kind: "designing"; name: string; started: number }
  | { kind: "created"; name: string; made: Take[]; errors: any[] };

export default function DesignPage({ active }: { active: boolean }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [langs, setLangs] = useState(() => sortLangs(COMMON_LANGS));
  const [lang, setLang] = useState("en-US");
  const [gender, setGender] = useState("");
  const [baseVoice, setBaseVoice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<any>(null);
  const [result, setResult] = useState<Result>({ kind: "empty" });
  const [chosen, setChosen] = useState<Voice | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const descRef = useRef<HTMLTextAreaElement>(null);
  const remixRef = useRef<HTMLDetailsElement>(null);

  const ensureLang = (code: string) =>
    setLangs((ls) => (ls.includes(code) ? ls : [...ls, code]));

  // showDesign(): on every visit, add the library's languages to the list.
  useEffect(() => {
    if (!active) return;
    loadDesigned().catch(() => {});
    loadLibrary()
      .then((lib) =>
        setLangs(
          sortLangs([...new Set([...COMMON_LANGS, ...lib.map((v) => v.lang)])]),
        ),
      )
      .catch(() => {});
  }, [active]);

  /** Fill the form from an earlier design so the user can recreate it. */
  useOn("design-prefill", ({ voice }: { voice: any }) => {
    setName(voice.display_name || "");
    setDesc(voice.prompted?.input || "");
    setGender(voice.gender || "");
    if (voice.language_code) {
      ensureLang(voice.language_code);
      setLang(voice.language_code);
    }
    const base = voice.prompted?.base_voice || null;
    setBaseVoice(base);
    if (remixRef.current) remixRef.current.open = Boolean(base);
    setError(null);
    setResult({ kind: "empty" });
    router.push("/design");
    toast(
      'Loaded the design. Press "Design voice" to create it. Each run gives a slightly different voice.',
      {
        timeout: 6000,
      },
    );
    requestAnimationFrame(() => nameRef.current?.focus());
  });

  async function chooseBase() {
    const v = await pickVoice({
      title: "Start from which voice?",
      selectedId: baseVoice,
    });
    if (v) setBaseVoice(v.id);
  }

  async function submit() {
    if (busyRef.current || !isEnabled("voice_design")) return;
    setError(null);
    const family = name.trim();
    const base = {
      description: desc.trim(),
      gender,
      language_code: lang,
      base_voice: baseVoice || null,
    };
    if (!family) {
      setError(new Error("Give the voice a name."));
      nameRef.current?.focus();
      return;
    }
    if (base.description.length < 10) {
      setError(new Error("Describe the voice in at least a sentence."));
      descRef.current?.focus();
      return;
    }

    // Continue numbering if this name already has variants ("Ember 1..3" -> "Ember 4..6").
    const existing = getFamilies().find(
      (f) => f.name.toLowerCase() === familyKey(family).toLowerCase(),
    );
    const start = existing
      ? Math.max(0, ...existing.variants.map((v) => variantNo(v.name)))
      : 0;
    const voiceName = existing ? existing.name : familyKey(family);

    busyRef.current = true;
    setBusy(true);
    setResult({ kind: "designing", name: voiceName, started: Date.now() });

    const job = { kind: "voice_design", label: `Voice design: ${voiceName}` };
    emit("job-start", job);
    let ok = false;
    try {
      const results = await Promise.allSettled(
        Array.from({ length: VARIANTS }, (_, i) => {
          const body = {
            ...base,
            display_name: `${voiceName} ${start + i + 1}`,
          };
          return designOne().then((res) => ({ res, body }));
        }),
      );
      const made: Take[] = [];
      for (const r of results) {
        if (r.status !== "fulfilled") continue;
        const { res, body } = r.value;
        const v = addDesigned({
          ...res.voice,
          display_name: res.voice.display_name || body.display_name,
          prompted: res.voice.prompted || { input: body.description },
          language_code: res.voice.language_code || body.language_code,
          type: "prompted",
        });
        made.push({ v, res });
      }
      if (!made.length) throw (results[0] as PromiseRejectedResult).reason;
      ok = true;
      setChosen(null);
      setResult({
        kind: "created",
        name: voiceName,
        made,
        errors: results
          .filter((r) => r.status === "rejected")
          .map((r) => (r as PromiseRejectedResult).reason),
      });
    } catch (err) {
      setResult({ kind: "empty" });
      setError(err);
    } finally {
      busyRef.current = false;
      setBusy(false);
      emit("job-end", { ...job, ok });
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      submit();
    }
  };

  function renderResult() {
    if (result.kind === "designing") {
      return (
        <div className="result-empty">
          <div>
            <GhostWave />
            <strong>{`Designing ${VARIANTS} takes of "${result.name}"`}</strong>
            <p>
              {"Usually 10 to 30 seconds. "}
              <Elapsed started={result.started} />
            </p>
          </div>
        </div>
      );
    }
    if (result.kind === "created") {
      // The takes side by side; the user keeps one as the primary. The rest stay as variants.
      const { name: family, made, errors } = result;
      return (
        <div className="created">
          <h2 className="created-title">{family}</h2>
          <div className="take-picks">
            {made.map(({ v, res }, i) => {
              const isChosen = chosen === v;
              return (
                <div
                  key={v.id}
                  className={cx("take-pick", isChosen && "chosen")}
                >
                  <span className="variant-name">{`Take ${i + 1}`}</span>
                  {res.sample_url ? (
                    <Player src={res.sample_url} label={`${v.name} sample`} />
                  ) : (
                    <span className="hint">No sample</span>
                  )}
                  {isChosen ? (
                    <span className="pill ok">
                      <Icon name="check" />
                      Kept
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setChosen(v);
                        setPrimary(family, v.id);
                      }}
                    >
                      Keep this
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {errors.length ? (
            <p className="hint">{`${errors.length} take${errors.length > 1 ? "s" : ""} failed: ${errors[0]?.message || "unknown error"}`}</p>
          ) : null}
          <div className="created-actions">
            {chosen ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  emit("use-voice", chosen);
                  router.push("/speak");
                }}
              >
                <Icon name="speak" />
                Use in Speak
              </button>
            ) : (
              <span className="hint">Listen, then keep your favourite.</span>
            )}
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => {
                setName("");
                setDesc("");
                setResult({ kind: "empty" });
                nameRef.current?.focus();
              }}
            >
              Design another
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="result-empty">
        <div>
          <GhostWave />
          <strong>Three takes appear here</strong>
          <p>Keep the one you like. The others stay as variants in Voices.</p>
        </div>
      </div>
    );
  }

  return (
    <section
      className="page"
      id="page-design"
      data-page="design"
      hidden={!active}
    >
      <header className="page-head">
        <div>
          <h1>Voice design</h1>
          <p>Describe a voice, then keep your favourite of three takes.</p>
        </div>
      </header>

      <div className="design-grid">
        <form
          className="panel panel-pad"
          id="design-form"
          noValidate
          onSubmit={onSubmit}
          onKeyDown={onKeyDown}
        >
          <div className="field">
            <span className="label">Start from an idea</span>
            <div className="chips" id="idea-chips">
              {IDEAS.map((idea) => (
                <button
                  key={idea.label}
                  type="button"
                  className="chip"
                  onClick={() => {
                    setName(idea.label);
                    setDesc(idea.desc);
                    setGender(idea.gender);
                    ensureLang(idea.lang);
                    setLang(idea.lang);
                    descRef.current?.focus();
                  }}
                >
                  {idea.label}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label className="label" htmlFor="design-name">
              Name
            </label>
            <input
              className="input"
              id="design-name"
              maxLength={80}
              required
              placeholder="For example: Late-night radio host"
              ref={nameRef}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="design-desc">
              Describe the voice{" "}
              <span
                className="aside"
                id="design-desc-count"
              >{`${desc.length.toLocaleString()} / 2,000`}</span>
            </label>
            <textarea
              className="textarea"
              id="design-desc"
              maxLength={2000}
              rows={6}
              required
              placeholder={
                "Who is speaking? Cover age, pitch, texture, accent, pace and attitude.\n\nFor example: a woman in her 40s with a low, smoky voice and a soft Irish lilt. Unhurried, intimate, a little amused, like she's sharing a secret."
              }
              ref={descRef}
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
            />
          </div>

          <div className="row">
            <div className="field">
              <label className="label" htmlFor="design-lang">
                Language and accent
              </label>
              <select
                className="select"
                id="design-lang"
                value={lang}
                onChange={(e) => setLang(e.target.value)}
              >
                {langs.map((c) => (
                  <option key={c} value={c}>
                    {`${languageName(c)} (${c})`}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <span className="label" id="gender-label">
                Gender
              </span>
              <div
                className="segmented"
                role="group"
                aria-labelledby="gender-label"
                id="design-gender"
              >
                {GENDERS.map(([value, text]) => (
                  <button
                    key={value}
                    type="button"
                    data-value={value}
                    aria-pressed={String(value === gender) as "true" | "false"}
                    onClick={() => setGender(value)}
                  >
                    {text}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <details className="advanced" id="remix-details" ref={remixRef}>
            <summary>Start from an existing voice</summary>
            <div className="field">
              <span className="label" id="remix-label">
                Base voice <span className="aside">Optional</span>
              </span>
              <VoiceSlot
                id="remix-voice"
                aria-describedby="remix-label"
                voiceId={baseVoice}
                placeholder={NO_BASE}
                compact
                onClick={chooseBase}
              />
              <p className="hint">
                Your description is applied on top of this voice&apos;s timbre.
              </p>
              {baseVoice ? (
                <button
                  type="button"
                  className="btn btn-sm btn-quiet clear-remix"
                  onClick={() => setBaseVoice(null)}
                >
                  <Icon name="x" />
                  Remove base voice
                </button>
              ) : null}
            </div>
          </details>

          <div
            className="form-error"
            id="design-error"
            role="alert"
            hidden={!error}
          >
            {error ? errorText(error) : null}
          </div>

          <div className="composer-foot">
            <span className="hint">Makes 3 takes. You keep one.</span>
            <button
              type="submit"
              className="btn btn-primary btn-lg"
              id="design-submit"
              title="Ctrl + Enter"
              disabled={busy}
            >
              {busy ? <span className="spinner" /> : null}
              <span className="btn-text">
                {busy ? "Designing…" : "Design voice"}
              </span>
            </button>
          </div>
        </form>

        <div>
          <div
            className={cx(
              "panel result",
              result.kind === "designing" && "designing",
            )}
            id="design-result"
            aria-live="polite"
          >
            {renderResult()}
          </div>
        </div>
      </div>
    </section>
  );
}
