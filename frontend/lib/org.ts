// Who is signed in (GET /v1/me) and which organization everything is scoped to.
// Browser storage is per user and per org: adcuesta:<userId>:<orgId>:<key> (see lib/store.ts).

import { api } from "./api";
import { emit } from "./bus";
import { setStoreScope } from "./store";

let me: any = null;
let orgId: string | null = null;
const lastOrgKey = (userId: string) => `adcuesta:${userId}:currentOrg`;

export const getMe = () => me;
export const getOrgs = (): any[] => me?.organizations || [];
export const getOrg = () => getOrgs().find((o) => o.id === orgId) || null;
export const currentOrgId = () => orgId;

/** Path under the current organization: orgPath('/jobs') -> /v1/orgs/<id>/jobs */
export function orgPath(path: string) {
  if (!orgId) throw new Error("No organization selected.");
  return `/v1/orgs/${orgId}${path}`;
}

const personal = () =>
  getOrgs().find((o) => o.kind === "personal") || getOrgs()[0] || null;

/** Load /v1/me and pick the organization: the last one used, else the personal org. */
export async function loadMe() {
  me = await api("/v1/me");
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(lastOrgKey(me.user.id));
  } catch {
    /* disabled */
  }
  const pick = getOrgs().find((o) => o.id === saved) || personal();
  applyOrg(pick?.id || null);
  return me;
}

function applyOrg(id: string | null) {
  orgId = id;
  setStoreScope(me ? `${me.user.id}:${id || "none"}` : null);
  if (me && id) {
    try {
      localStorage.setItem(lastOrgKey(me.user.id), id);
    } catch {
      /* disabled */
    }
  }
}

/** Switch organization. Pages listen for 'org-changed' and reload their data. */
export function setOrg(id: string) {
  if (id === orgId || !getOrgs().some((o) => o.id === id)) return;
  applyOrg(id);
  emit("org-changed", getOrg());
}

/** Access to the current org was lost: reload the org list and fall back to the personal org. */
export async function recoverOrg() {
  const before = orgId;
  me = await api("/v1/me");
  if (getOrgs().some((o) => o.id === before)) return false;
  applyOrg(personal()?.id || null);
  emit("org-changed", getOrg());
  return true;
}

export function clearMe() {
  me = null;
  orgId = null;
  setStoreScope(null);
}
