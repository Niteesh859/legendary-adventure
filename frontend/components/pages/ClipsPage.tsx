"use client";

// Asset library: Audio clips, grouped into projects, newest first, with "Load more".
// Voice-design samples appear only when Voice design is available and "Show voice samples" is on.
// The sidebar count (#nav-clip-count) is drawn by Studio.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { api, errorText } from "@/lib/api";
import { useOn } from "@/lib/bus";
import { isEnabled } from "@/lib/catalog";
import { READ_ONLY, SUPPORTS } from "@/lib/config";
import { confirmDialog } from "@/lib/dialogs";
import { debounce, fmtSeconds, fullTime, relTime } from "@/lib/format";
import { orgPath } from "@/lib/org";
import { downloadAsset } from "@/lib/player";
import {
  getProjects,
  getUnfiled,
  getTotalClips,
  projectName,
  loadProjects,
  newProject,
  renameProject,
  archiveProject,
  moveClips,
  setCurrentProject,
} from "@/lib/projects";
import { store } from "@/lib/store";
import { errorToast, toast } from "@/lib/toast";
import { describeVoices } from "@/lib/voices";
import Player from "../Player";
import TokenText from "../TokenText";
import { FadedText, Icon, Menu, NOT_YET, type MenuItem } from "../ui";

const PAGE = 24;
const SAMPLES_KEY = "clipsShowSamples";

// What the clip list shows: nothing yet, the clips of the last load, or an error.
// project and q are the ones the list was loaded with.
type ListView =
  | { kind: "none" }
  | { kind: "clips"; items: any[]; project: string; q: string }
  | { kind: "error"; text: string };

export default function ClipsPage({
  active,
  params,
}: {
  active: boolean;
  params: URLSearchParams;
}) {
  const router = useRouter();
  const [samples, setSamples] = useState(false);
  const [list, setList] = useState<ListView>({ kind: "none" });
  const [moreHidden, setMoreHidden] = useState(true);
  const [moreDisabled, setMoreDisabled] = useState(false);
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  // The loader reads these; showClips() sets them before it loads.
  const projectRef = useRef("");
  const samplesRef = useRef(false);
  const visible = useRef(false);
  const cursor = useRef<string | null>(null);
  const request = useRef(0);
  const qRef = useRef<HTMLInputElement>(null);
  const searchLater = useRef<(() => void) | null>(null);

  // '' = all clips, 'none' = no project, or a project id (from /clips?project=ID)
  const query = params.toString();
  const project = new URLSearchParams(query).get("project") || "";

  const showSamples = () => isEnabled("voice_design") && samplesRef.current;

  async function loadPage(append: boolean) {
    const mine = ++request.current;
    const current = projectRef.current;
    const qs = new URLSearchParams({ limit: String(PAGE) });
    if (!showSamples()) qs.set("service", "tts");
    if (current) qs.set("project_id", current);
    const q = qRef.current?.value.trim() || "";
    if (q) qs.set("q", q);
    if (append && cursor.current) qs.set("cursor", cursor.current);
    setMoreDisabled(true);
    try {
      const data = await api(orgPath(`/assets?${qs}`));
      if (mine !== request.current) return;
      cursor.current = data.next_cursor;
      setList((prev) =>
        append && prev.kind === "clips"
          ? { ...prev, items: [...prev.items, ...data.items] }
          : { kind: "clips", items: data.items, project: current, q },
      );
      setMoreHidden(!cursor.current);
    } catch (err) {
      if (mine !== request.current) return;
      setList({ kind: "error", text: errorText(err) });
      setMoreHidden(true);
    } finally {
      setMoreDisabled(false);
    }
  }

  function refresh() {
    cursor.current = null;
    return loadPage(false);
  }

  function onSearch() {
    searchLater.current ??= debounce(() => refresh(), 250);
    searchLater.current();
  }

  async function addProject() {
    const made = await newProject();
    if (made) router.push(`/clips?project=${made.id}`);
  }

  function showClips(p: string) {
    projectRef.current = p;
    samplesRef.current = store.get(SAMPLES_KEY, false);
    setSamples(samplesRef.current);
    refresh();
    loadProjects().catch(() => {});
  }

  // showClips(params): on every visit and whenever the query changes.
  useEffect(() => {
    visible.current = active;
    if (active) showClips(project);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, query]);

  useOn("projects", rerender);
  useOn("clips-moved", () => {
    if (visible.current) refresh();
  });
  useOn("clips-changed", () => {
    if (visible.current) refresh();
  });
  useOn("org-changed", () => {
    projectRef.current = "";
    if (visible.current) router.push("/clips");
  });

  // ---------------------------------------------------------------------------
  // Project list

  function projectLink(
    value: string,
    label: string,
    count: number | null,
    iconName: string,
    extra: ReactNode = null,
  ) {
    const current = value === project;
    return (
      <li
        key={value || "all"}
        className={`project-item ${current ? "is-current" : ""}`}
      >
        <Link
          href={value ? `/clips?project=${value}` : "/clips"}
          aria-current={current ? "page" : undefined}
        >
          <Icon name={iconName} />
          <span className="project-name">{label}</span>
          {count == null ? (
            ""
          ) : (
            <span className="project-count">{String(count)}</span>
          )}
        </Link>
        {extra}
      </li>
    );
  }

  const projects = getProjects();
  const named = project && project !== "none" ? projectName(project) : null;

  // ---------------------------------------------------------------------------
  // Clips

  function moveMenu(c: any) {
    const items: MenuItem[] = [
      { heading: "Move to project" },
      ...getProjects().map(
        (p: any): MenuItem => [
          p.name,
          () => moveClips([c.id], p.id),
          "",
          { checked: c.project_id === p.id },
        ],
      ),
      [
        "No project",
        () => moveClips([c.id], null),
        "",
        { checked: !c.project_id },
      ],
      "-",
      [
        "New project…",
        async () => {
          const p = await newProject();
          if (p) moveClips([c.id], p.id);
        },
      ],
    ];
    const off = !SUPPORTS.moveClips;
    return (
      <Menu
        items={items}
        label="Move to project"
        icon="folder"
        className={off ? "unavailable" : undefined}
        disabled={off}
        title={off ? NOT_YET : undefined}
      />
    );
  }

  async function deleteClip(c: any) {
    const ok = await confirmDialog({
      title: "Delete this clip?",
      text: "The audio file is removed for everyone in this workspace.",
      ok: "Delete clip",
    });
    if (!ok) return;
    try {
      const res = await api(orgPath(`/assets/${c.id}`), { method: "DELETE" });
      const deletion_status = res?.deletion_status || "DELETION_PENDING";
      setList((prev) =>
        prev.kind === "clips"
          ? {
              ...prev,
              items: prev.items.map((x) =>
                x.id === c.id ? { ...x, deletion_status } : x,
              ),
            }
          : prev,
      );
      toast("Deleting the clip…", { timeout: 2500 });
      setTimeout(() => {
        loadProjects().catch(() => {});
        if (visible.current) refresh();
      }, 4000);
    } catch (err) {
      errorToast(err);
    }
  }

  function clipCard(c: any, listProject: string) {
    const isDesign = c.service === "voice_design";
    const isDialogue = (c.voices || []).length > 1;
    const live = c.deletion_status === "ACTIVE";
    const [tagClass, tagText] = isDesign
      ? ["designed", "Voice sample"]
      : isDialogue
        ? ["kind-tts", "Dialogue"]
        : ["kind-tts", "Speech"];
    const file = `adcuesta-${isDesign ? "sample" : "take"}-${c.id.slice(0, 8)}.wav`;
    const inProject = c.project_id && projectName(c.project_id);
    return (
      <article key={c.id} className={`clip ${live ? "" : "is-deleting"}`}>
        <div className="take-meta">
          <span className={`pill ${tagClass}`}>{tagText}</span>
          {c.voices ? (
            <strong title={describeVoices(c.voices)}>
              {describeVoices(c.voices)}
            </strong>
          ) : (
            <FadedText text="Voice" as="strong" />
          )}
          <time dateTime={c.created_at} title={fullTime(c.created_at)}>
            {relTime(c.created_at)}
          </time>
        </div>
        {live ? (
          <Player assetId={c.id} label="clip" />
        ) : (
          <p className="hint">
            <span className="pill">
              {c.deletion_status === "DELETION_PENDING"
                ? "Deleting…"
                : "Deleted"}
            </span>
          </p>
        )}
        {c.summary ? (
          <TokenText text={c.summary} className="take-text" title={c.summary} />
        ) : (
          <FadedText
            text="Script not available yet"
            as="p"
            className="take-text"
          />
        )}
        <div className="take-actions">
          <span className="facts">
            {fmtSeconds(c.duration_ms / 1000)}
            {!listProject && inProject ? (
              <span className="clip-project">
                <Icon name="folder" />
                {inProject}
              </span>
            ) : (
              ""
            )}
          </span>
          {live ? (
            <button
              type="button"
              className="btn btn-sm btn-quiet"
              title="Download WAV"
              onClick={() => downloadAsset(c.id, file)}
            >
              <Icon name="download" />
              WAV
            </button>
          ) : null}
          {live ? moveMenu(c) : null}
          {live && !READ_ONLY ? (
            <button
              type="button"
              className="btn btn-sm btn-quiet btn-icon btn-danger"
              aria-label="Delete clip"
              title="Delete clip"
              onClick={() => deleteClip(c)}
            >
              <Icon name="trash" />
            </button>
          ) : null}
        </div>
      </article>
    );
  }

  function emptyState(q: string, listProject: string) {
    let title = "No clips yet",
      text = "Speech you generate is saved here.";
    if (q) [title, text] = ["No clips match", "Try another search."];
    else if (listProject === "none")
      [title, text] = [
        "Every clip is in a project",
        "Clips you make without a project show up here.",
      ];
    else if (listProject)
      [title, text] = [
        "This project is empty",
        'Pick it under "Save to" on the Speak page, or move clips here from another project.',
      ];
    return (
      <div className="panel empty-state">
        <strong>{title}</strong>
        {text}
        {q ? (
          ""
        ) : (
          <div>
            <Link className="btn btn-primary" href="/speak">
              Generate speech
            </Link>
          </div>
        )}
      </div>
    );
  }

  const searchOff = !SUPPORTS.clipSearch; // the API has no text search yet

  return (
    <section
      className="page"
      id="page-clips"
      data-page="clips"
      hidden={!active}
    >
      <header className="page-head">
        <div>
          <h1>Audio clips</h1>
          <p id="clips-intro">
            Speech you&apos;ve generated, organised into projects.
          </p>
        </div>
      </header>
      <div className="clips-layout">
        <nav className="projects-nav" aria-label="Projects">
          <div className="projects-nav-head">
            <h2 className="nav-heading">Projects</h2>
            <button
              type="button"
              className="btn btn-sm btn-quiet btn-icon"
              id="new-project"
              disabled={READ_ONLY}
              aria-label="New project"
              title="New project"
              onClick={addProject}
            >
              <svg aria-hidden="true">
                <use href="#i-plus" />
              </svg>
            </button>
          </div>
          <ul className="projects-list" id="projects-list">
            {projectLink("", "All clips", getTotalClips() || null, "clips")}
            {projectLink("none", "No project", getUnfiled() || null, "inbox")}
            {projects.map((p: any) =>
              projectLink(
                p.id,
                p.name,
                p.asset_count || null,
                "folder",
                !READ_ONLY && (
                  <Menu
                    items={[
                      ["Rename", () => renameProject(p)],
                      [
                        "Archive project",
                        async () => {
                          if (
                            (await archiveProject(p)) &&
                            projectRef.current === p.id
                          )
                            router.push("/clips");
                        },
                        "danger",
                      ],
                    ]}
                    label={`Actions for ${p.name}`}
                  />
                ),
              ),
            )}
            {projects.length || READ_ONLY ? (
              ""
            ) : (
              <li className="projects-empty">
                <button
                  type="button"
                  className="btn btn-sm btn-quiet"
                  onClick={addProject}
                >
                  <Icon name="plus" />
                  New project
                </button>
              </li>
            )}
          </ul>
        </nav>
        <div className="clips-main">
          <div className="clips-head">
            <h2 className="clips-title" id="clips-title">
              {project === "none"
                ? "No project"
                : named || (project ? "Project" : "All clips")}
            </h2>
            <div className="clips-head-actions" id="clips-head-actions">
              {named ? (
                <Link
                  className="btn btn-sm"
                  href="/speak"
                  onClick={() => setCurrentProject(project)}
                >
                  <Icon name="speak" />
                  Make speech in this project
                </Link>
              ) : null}
            </div>
          </div>
          <div className="toolbar">
            <label className="sr-only" htmlFor="clips-q">
              Search clips
            </label>
            <input
              ref={qRef}
              className={`input search${searchOff ? " unavailable" : ""}`}
              id="clips-q"
              type="search"
              placeholder="Search by script or voice"
              onChange={onSearch}
              disabled={searchOff}
              aria-disabled={searchOff || undefined}
              title={searchOff ? NOT_YET : undefined}
            />
            <label className="switch" hidden={!isEnabled("voice_design")}>
              <input
                type="checkbox"
                role="switch"
                id="clips-samples"
                checked={samples}
                onChange={(e) => {
                  samplesRef.current = e.target.checked;
                  setSamples(e.target.checked);
                  store.set(SAMPLES_KEY, e.target.checked);
                  refresh();
                }}
              />
              <span className="switch-track" aria-hidden="true"></span>
              Show voice samples
            </label>
          </div>
          <div className="clips-grid" id="clips-list">
            {list.kind === "error" ? (
              <div className="panel empty-state">
                <strong>Could not load clips</strong>
                {list.text}
              </div>
            ) : list.kind === "clips" ? (
              list.items.length ? (
                list.items.map((c) => clipCard(c, list.project))
              ) : (
                emptyState(list.q, list.project)
              )
            ) : null}
          </div>
          <div className="list-foot plain">
            <button
              type="button"
              className="btn"
              id="clips-more"
              hidden={moreHidden}
              disabled={moreDisabled}
              onClick={() => loadPage(true)}
            >
              Load more
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
