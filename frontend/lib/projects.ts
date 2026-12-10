// Projects: named folders for clips. Speech made on the Speak page goes into the current project,
// and the Audio clips library can filter by project and move clips between them.
// Ids are UUID strings. Projects are archived, not deleted; archived ones leave every picker.

import { api, errorText } from "./api";
import { emit } from "./bus";
import { store } from "./store";
import { toast, errorToast } from "./toast";
import { promptDialog, confirmDialog } from "./dialogs";
import { orgPath } from "./org";

const CURRENT_KEY = "currentProject";
let state: { projects: any[]; unfiled: number; loaded: boolean } = {
  projects: [],
  unfiled: 0,
  loaded: false,
};

/** Projects that are not archived. */
export const getProjects = () => state.projects.filter((p) => !p.is_archived);
export const getUnfiled = () => state.unfiled;
/** Every clip, archived projects included. */
export const getTotalClips = () =>
  state.projects.reduce((n, p) => n + (p.asset_count || 0), state.unfiled);
export const projectName = (id: string | null | undefined): string | null =>
  state.projects.find((p) => p.id === id)?.name || null;

/** The project new speech is saved into, or null for "No project". */
export function getCurrentProject(): string | null {
  const id = store.get<unknown>(CURRENT_KEY, null);
  if (typeof id !== "string") return null;
  return state.loaded && !getProjects().some((p) => p.id === id) ? null : id;
}

export function setCurrentProject(id: string | null) {
  store.set(CURRENT_KEY, id || null);
  emit("current-project", getCurrentProject());
}

export async function loadProjects() {
  const data = await api(orgPath("/projects"));
  state = { projects: data.items, unfiled: data.unfiled_count, loaded: true };
  if (store.get(CURRENT_KEY, null) && !getCurrentProject())
    store.set(CURRENT_KEY, null);
  emit("projects", state);
  return state;
}

export function resetProjects() {
  state = { projects: [], unfiled: 0, loaded: false };
}

type AskOpts = {
  title: string;
  label?: string;
  value?: string;
  ok?: string;
  placeholder?: string;
};

/** Ask for a name until it is accepted or the user cancels. send(name) does the request. */
async function askName(opts: AskOpts, send: (name: string) => Promise<any>) {
  let error = "";
  let value = opts.value || "";
  for (;;) {
    const name = await promptDialog({ ...opts, value, error });
    if (!name || name === opts.value) return null;
    try {
      return await send(name);
    } catch (err: any) {
      if (
        err.code !== "PROJECT_NAME_TAKEN" &&
        err.code !== "VALIDATION_FAILED"
      ) {
        errorToast(err);
        return null;
      }
      error = errorText(err);
      value = name;
    }
  }
}

/** Ask for a name and create a project. Resolves to the new project, or null. */
export async function newProject({
  makeCurrent = false,
}: { makeCurrent?: boolean } = {}) {
  const project = await askName(
    {
      title: "New project",
      label: "Project name",
      ok: "Create project",
      placeholder: "e.g. Spring launch ad",
    },
    (name) => api(orgPath("/projects"), { method: "POST", body: { name } }),
  );
  if (!project) return null;
  await loadProjects();
  if (makeCurrent) setCurrentProject(project.id);
  toast(`Project "${project.name}" created.`, { timeout: 2500 });
  return project;
}

export async function renameProject(project: any) {
  const done = await askName(
    {
      title: "Rename project",
      label: "Project name",
      value: project.name,
      ok: "Rename",
    },
    (name) =>
      api(orgPath(`/projects/${project.id}`), {
        method: "PATCH",
        body: { name },
      }),
  );
  if (done) await loadProjects();
}

export async function archiveProject(project: any) {
  const ok = await confirmDialog({
    title: `Archive "${project.name}"?`,
    text: "Its clips are kept.",
    ok: "Archive project",
  });
  if (!ok) return false;
  try {
    await api(orgPath(`/projects/${project.id}`), {
      method: "PATCH",
      body: { is_archived: true },
    });
    if (store.get(CURRENT_KEY, null) === project.id)
      store.set(CURRENT_KEY, null);
    await loadProjects();
    emit("current-project", getCurrentProject());
    return true;
  } catch (err) {
    errorToast(err);
    return false;
  }
}

/** Move clips (asset ids) into a project, or out of every project with null. One request per clip. */
export async function moveClips(ids: string[], projectId: string | null) {
  try {
    for (const id of ids)
      await api(orgPath(`/assets/${id}`), {
        method: "PATCH",
        body: { project_id: projectId },
      });
    await loadProjects();
    toast(
      projectId
        ? `Moved to "${projectName(projectId)}".`
        : "Removed from the project.",
      { timeout: 2500 },
    );
    emit("clips-moved", { ids, projectId });
    return true;
  } catch (err) {
    errorToast(err);
    return false;
  }
}
