"use client";

// Voice list (= mountVoiceBrowser): tabs (designed / library), filters and the list.
// mode 'browse' on the Voices page, 'pick' inside the voice picker dialog.

import Link from "next/link";
import { useEffect, useMemo, useReducer, useState } from "react";
import { canUseVoiceLibrary } from "@/lib/config";
import { useOn } from "@/lib/bus";
import { errorText } from "@/lib/api";
import { copyText, debounce, languageName } from "@/lib/format";
import {
  deleteVoice,
  deleteVoices,
  getDesigned,
  getFamilies,
  getLibrary,
  getLoadErrors,
  loadDesigned,
  loadLibrary,
  retryLibrary,
  setPrimary,
  variantNo,
  voiceTabs,
  type Family,
  type Voice,
} from "@/lib/voices";
import { Icon, Menu, NOT_YET, cx } from "./ui";
import Player from "./Player";
import VoiceAvatar from "./VoiceAvatar";

const PAGE = 60;

type Filters = {
  q: string;
  lang: string;
  gender: string;
  pitch: string;
  collection: string;
};
const NO_FILTERS: Filters = {
  q: "",
  lang: "",
  gender: "",
  pitch: "",
  collection: "",
};

export type VoiceBrowserProps = {
  mode?: "browse" | "pick";
  selectedId?: string | null;
  onPick?: (v: Voice) => void;
  onUse?: (v: Voice) => void;
  onNavigate?: () => void;
  initialTab?: string | null;
  tabs?: string[];
};

/** A mini player for a voice's preview file, or nothing when it has none. */
const samplePlayer = (v: Voice, label: string) =>
  v.sample ? <Player src={v.sample} size="mini" label={label} /> : null;

export default function VoiceBrowser(opts: VoiceBrowserProps) {
  const mode = opts.mode || "browse";
  const [tabs] = useState(() => opts.tabs || voiceTabs());
  const [tab, setTab] = useState(() =>
    opts.initialTab && tabs.includes(opts.initialTab)
      ? opts.initialTab
      : tabs[0],
  );
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [query, setQuery] = useState(""); // the search box; filters.q follows it after a short pause
  const [limit, setLimit] = useState(PAGE);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  useOn("voices", rerender);

  const designed = getDesigned();
  const library = getLibrary();
  const errors = getLoadErrors();

  // Load whichever catalog the open tab needs (the loaders share one request).
  useEffect(() => {
    if (tab === "designed" && !getDesigned() && !getLoadErrors().designed)
      loadDesigned().catch(() => {});
    if (
      tab === "library" &&
      canUseVoiceLibrary() &&
      !getLibrary() &&
      !getLoadErrors().library
    )
      loadLibrary().catch(() => {});
  });

  const applyQuery = useMemo(
    () =>
      debounce((q: string) => {
        setFilters((f) => ({ ...f, q }));
        setLimit(PAGE);
      }, 180),
    [],
  );

  const listClass = cx("voice-list", mode === "browse" && "panel");

  function renderDesigned() {
    if (errors.designed && !designed)
      return errorPanel(errors.designed, () => loadDesigned().catch(() => {}));
    if (!designed) return loadingPanel("Loading your voices…");
    return (
      <div className={listClass}>
        {!designed.length ? (
          <div className="empty-state">
            <strong>No designed voices yet</strong>
            Describe a voice and pick your favourite of three takes.
            <div>
              <Link
                className="btn btn-primary"
                href="/design"
                onClick={() => opts.onNavigate?.()}
              >
                Design a voice
              </Link>
            </div>
          </div>
        ) : (
          getFamilies().map((f) => familyRow(f))
        )}
      </div>
    );
  }

  function renderLibrary() {
    if (!canUseVoiceLibrary()) {
      return (
        <div className="panel empty-state unavailable" title={NOT_YET}>
          <strong>Voice library</strong>
          Ready-made voices to preview and use will be listed here.
        </div>
      );
    }
    if (errors.library && !library)
      return errorPanel(errors.library, () => retryLibrary().catch(() => {}));
    if (!library) return loadingPanel("Loading the voice library…");

    const langs = [...new Set(library.map((v) => v.lang))].sort((a, b) =>
      languageName(a).localeCompare(languageName(b)),
    );
    const select = (
      key: keyof Filters,
      label: string,
      options: [string, string][],
    ) => (
      <select
        className="select"
        aria-label={label}
        value={filters[key]}
        onChange={(e) => {
          const value = e.target.value;
          setFilters((f) => ({ ...f, [key]: value }));
          setLimit(PAGE);
        }}
      >
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    );

    const results = filterLibrary(library, filters);
    return (
      <>
        <div className="toolbar">
          <input
            className="input search"
            type="search"
            placeholder="Search voices"
            aria-label="Search voices"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              applyQuery(e.target.value);
            }}
          />
          {select("lang", "Language", [
            ["", "All languages"],
            ...langs.map((l): [string, string] => [l, languageName(l)]),
          ])}
          {select("gender", "Gender", [
            ["", "Any gender"],
            ["female", "Female"],
            ["male", "Male"],
          ])}
          <span className="result-count" aria-live="polite">
            {`${results.length.toLocaleString()} voice${results.length === 1 ? "" : "s"}`}
          </span>
        </div>
        <div className={listClass}>
          {!results.length ? (
            <div className="empty-state">
              <strong>No voices match these filters</strong>
              Try a broader search or clear a filter.
              <div>
                <button
                  className="btn"
                  type="button"
                  onClick={() => {
                    setFilters(NO_FILTERS);
                    setQuery("");
                  }}
                >
                  Clear filters
                </button>
              </div>
            </div>
          ) : (
            <>
              {results.slice(0, limit).map((v) => voiceRow(v))}
              {results.length > limit ? (
                <div className="list-foot">
                  <button
                    className="btn"
                    type="button"
                    onClick={() => setLimit((n) => n + PAGE)}
                  >
                    {`Show ${Math.min(PAGE, results.length - limit)} more of ${(results.length - limit).toLocaleString()}`}
                  </button>
                </div>
              ) : null}
            </>
          )}
        </div>
      </>
    );
  }

  function familyRow(f: Family) {
    const v = f.primary;
    const multi = f.variants.length > 1;
    const selectedVariant = opts.selectedId
      ? f.variants.find((x) => x.id === opts.selectedId)
      : null;
    // A selected variant that is not the primary opens the variant list.
    const open =
      toggled[f.name] ?? Boolean(selectedVariant && selectedVariant !== v);

    const toggle = multi ? (
      <button
        type="button"
        className="btn btn-sm btn-quiet variants-toggle"
        aria-expanded={String(open) as "true" | "false"}
        onClick={() => setToggled((t) => ({ ...t, [f.name]: !open }))}
      >
        {`${f.variants.length} variants`}
        <Icon name="chevron" className="chev" />
      </button>
    ) : null;

    const sel = selectedVariant === v;
    const actions = (
      <div className="actions">
        {samplePlayer(v, `${f.name} sample`)}
        {mode === "pick" ? (
          <button
            className={cx("btn btn-sm", !sel && "btn-primary")}
            type="button"
            onClick={() => opts.onPick?.(v)}
          >
            {sel ? "Selected" : "Select"}
          </button>
        ) : (
          <>
            <button
              className="btn btn-sm"
              type="button"
              onClick={() => opts.onUse?.(v)}
            >
              Use
            </button>
            <Menu
              items={[
                ["Copy voice ID", () => copyText(v.id, "Voice ID copied")],
                [
                  multi
                    ? `Delete all ${f.variants.length} variants`
                    : "Delete voice",
                  () => deleteVoices(f.variants, f.name),
                  "danger",
                ],
              ]}
            />
          </>
        )}
      </div>
    );

    const variants = multi ? (
      <div className="variants" hidden={!open}>
        {f.variants.map((x) => {
          const isPrimary = x === v;
          const right =
            mode === "pick" ? (
              <button
                className={cx(
                  "btn btn-sm",
                  opts.selectedId !== x.id && "btn-quiet",
                )}
                type="button"
                onClick={() => opts.onPick?.(x)}
              >
                {opts.selectedId === x.id ? "Selected" : "Select"}
              </button>
            ) : isPrimary ? null : (
              <button
                className="btn btn-sm btn-quiet btn-icon btn-danger"
                type="button"
                title="Delete this variant"
                aria-label={`Delete ${x.name}`}
                onClick={() => deleteVoices([x], x.name)}
              >
                <Icon name="trash" />
              </button>
            );
          return (
            <div
              key={x.id}
              className={cx("variant-row", isPrimary && "is-primary")}
            >
              {samplePlayer(x, `${x.name} sample`)}
              <span className="variant-name">{`Variant ${variantNo(x.name) || f.variants.indexOf(x) + 1}`}</span>
              {isPrimary ? (
                <span className="pill ok">
                  <Icon name="check" />
                  Primary
                </span>
              ) : (
                <button
                  className="btn btn-sm"
                  type="button"
                  onClick={() => setPrimary(f.name, x.id)}
                >
                  Set as primary
                </button>
              )}
              {right}
            </div>
          );
        })}
      </div>
    ) : null;

    return (
      <div key={f.name} className={cx("family", selectedVariant && "selected")}>
        <div className="voice-row family-row">
          <VoiceAvatar id={v.id} designed />
          <div className="info">
            <strong>{f.name}</strong>
            {v.description ? (
              <p title={v.description}>{v.description}</p>
            ) : null}
          </div>
          {toggle || <span />}
          {actions}
        </div>
        {variants}
      </div>
    );
  }

  function voiceRow(v: Voice) {
    const selected = Boolean(
      opts.selectedId &&
        (opts.selectedId === v.id ||
          String(opts.selectedId).toLowerCase() === v.id.toLowerCase()),
    );
    const traits = v.designed ? (
      <div className="traits">
        {v.lang ? (
          <div>
            <b>{languageName(v.lang)}</b>
          </div>
        ) : null}
        {v.expires ? (
          <div>{`Kept until ${new Date(v.expires).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`}</div>
        ) : null}
      </div>
    ) : (
      <div className="traits">
        <div>
          <b>{v.accent || languageName(v.lang)}</b>
        </div>
        <div>
          {[v.gender, v.pitch && `${v.pitch} pitch`].filter(Boolean).join(", ")}
        </div>
        {v.persona ? <div>{v.persona.replace(/\s*\(.*\)$/, "")}</div> : null}
      </div>
    );

    return (
      <div key={v.id} className={cx("voice-row", selected && "selected")}>
        <VoiceAvatar id={v.id} designed={v.designed} />
        <div className="info">
          <strong>
            {v.name}
            {v.designed ? (
              <span className="pill designed">
                {v.type === "replicated" ? "Replicated" : "Designed"}
              </span>
            ) : null}
            {v.classic ? <span className="pill">Classic</span> : null}
          </strong>
          {v.description ? <p title={v.description}>{v.description}</p> : null}
        </div>
        {traits}
        <div className="actions">
          {samplePlayer(v, `${v.name} sample`)}
          {mode === "pick" ? (
            <button
              className={cx("btn btn-sm", !selected && "btn-primary")}
              type="button"
              onClick={() => opts.onPick?.(v)}
            >
              {selected ? "Selected" : "Select"}
            </button>
          ) : (
            <>
              <button
                className="btn btn-sm"
                type="button"
                title="Use this voice on the Speak page"
                onClick={() => opts.onUse?.(v)}
              >
                <Icon name="speak" />
                <span className="btn-label">Use</span>
              </button>
              {v.designed ? (
                <>
                  <button
                    className="btn btn-sm btn-quiet btn-icon"
                    type="button"
                    title="Copy voice ID"
                    aria-label={`Copy ID of ${v.name}`}
                    onClick={() => copyText(v.id, "Voice ID copied")}
                  >
                    <Icon name="copy" />
                  </button>
                  <button
                    className="btn btn-sm btn-quiet btn-icon btn-danger"
                    type="button"
                    title="Delete voice"
                    aria-label={`Delete ${v.name}`}
                    onClick={() => deleteVoice(v)}
                  >
                    <Icon name="trash" />
                  </button>
                </>
              ) : null}
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      {tabs.length > 1 ? (
        <div className="tabs" role="tablist">
          {tabs.map((t) => {
            const count =
              t === "designed"
                ? designed
                  ? getFamilies().length
                  : null
                : library?.length;
            return (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={String(t === tab) as "true" | "false"}
                onClick={() => {
                  setTab(t);
                  setLimit(PAGE);
                }}
              >
                {t === "designed" ? "Your voices" : "Library"}
                {count != null ? (
                  <span className="count">{count.toLocaleString()}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
      <div>{tab === "designed" ? renderDesigned() : renderLibrary()}</div>
    </>
  );
}

function filterLibrary(lib: Voice[], f: Filters) {
  const q = f.q.trim().toLowerCase();
  const terms = q ? q.split(/\s+/) : [];
  return lib.filter((v) => {
    if (f.lang && v.lang !== f.lang) return false;
    if (f.gender && v.gender !== f.gender) return false;
    if (f.pitch && v.pitch !== f.pitch) return false;
    if (f.collection === "classic" && !v.classic) return false;
    if (f.collection === "extended" && v.classic) return false;
    if (terms.length) {
      const hay =
        `${v.name} ${v.id} ${v.accent} ${languageName(v.lang)} ${v.persona} ${v.context} ${v.description} ${v.gender}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    }
    return true;
  });
}

function loadingPanel(text: string) {
  return (
    <div className="panel empty-state">
      <div
        style={{
          display: "flex",
          justifyContent: "center",
          marginBottom: "10px",
        }}
      >
        <span className="spinner" />
      </div>
      {text}
    </div>
  );
}

function errorPanel(err: any, retry: () => void) {
  return (
    <div className="panel empty-state">
      <strong>Could not load voices</strong>
      {errorText(err)}
      <div>
        <button className="btn" type="button" onClick={retry}>
          <Icon name="refresh" />
          Try again
        </button>
      </div>
    </div>
  );
}
