// Sign-in, one interface for three modes (NEXT_PUBLIC_AUTH_MODE):
//   mock    - no network; a seeded user picked in this browser (defaults to Ravi).
//   local   - the local backend's JWT gateway. POST /local/token returns a five-minute access token for its one
//             synthetic owner (the seeded Ravi account after `scripts/local seed-scenarios`). Renewed as needed.
//   cognito - Cognito hosted sign-in (Google or email and password), authorization code + PKCE, public client.
// Tokens stay in memory and sessionStorage only, and are never logged.

import type { UserManager } from "oidc-client-ts";
import { AUTH_MODE, COGNITO, API_URL } from "./config";

export type PickableUser = { id: string; name: string; note: string };

/** Seeded users (mirror of the backend seed, docs/frontend-migration.md section 8). */
export const SEED_USERS: PickableUser[] = [
  {
    id: "10000000-0000-4000-8000-000000000001",
    name: "Asha",
    note: "Admin. 49 credits, 1 held",
  },
  {
    id: "10000000-0000-4000-8000-000000000002",
    name: "Ravi",
    note: "Owner of Studio Team. A job is running",
  },
  {
    id: "10000000-0000-4000-8000-000000000003",
    name: "Meena",
    note: "No credits. Member of Studio Team",
  },
  {
    id: "10000000-0000-4000-8000-000000000004",
    name: "Dev",
    note: "Removed from Studio Team",
  },
  {
    id: "10000000-0000-4000-8000-000000000005",
    name: "Kiran",
    note: "Suspended",
  },
];

/** The local gateway signs every token for the same synthetic user. */
const LOCAL_USERS: PickableUser[] = [
  {
    id: "local-owner",
    name: "Local owner",
    note: "The local gateway test account (Ravi after seed-scenarios)",
  },
];
export const pickableUsers = () =>
  AUTH_MODE === "local" ? LOCAL_USERS : SEED_USERS;

const PICK_KEY = "adcuesta:auth-user";
const listeners = new Set<(signedIn: boolean) => void>();
let manager: UserManager | null = null; // oidc-client-ts UserManager (cognito mode)
let accessToken: string | null = null;
let pickedUser: PickableUser | null = null;
let tokenExp = 0; // local mode: expiry of accessToken, in ms

const notify = () => {
  for (const fn of listeners) fn(isSignedIn());
};
export const onChange = (fn: (signedIn: boolean) => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const usesPicker = () => AUTH_MODE !== "cognito";
export const isSignedIn = () =>
  AUTH_MODE === "mock" ? Boolean(pickedUser) : Boolean(accessToken);

/** Seconds-since-epoch exp claim of a JWT, in ms. The token is not verified here: the server does that. */
function expiryOf(token: string) {
  try {
    const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return Number(JSON.parse(atob(part)).exp) * 1000 || 0;
  } catch {
    return 0;
  }
}

/** Local mode: ask the gateway for a fresh test token. Resolves to true on success. */
async function fetchLocalToken() {
  try {
    const resp = await fetch(`${API_URL}/local/token`, {
      method: "POST",
      headers: { "X-Local-Test": "1" },
    });
    if (!resp.ok) return false;
    accessToken = (await resp.text()).trim();
    tokenExp = expiryOf(accessToken);
    return Boolean(accessToken);
  } catch {
    return false;
  }
}

async function cognitoManager() {
  if (manager) return manager;
  const { UserManager, WebStorageStateStore } = await import("oidc-client-ts");
  const authority = `https://cognito-idp.${COGNITO.region}.amazonaws.com/${COGNITO.userPoolId}`;
  const um = new UserManager({
    authority,
    client_id: COGNITO.clientId,
    redirect_uri: `${location.origin}/`,
    post_logout_redirect_uri: `${location.origin}/`,
    response_type: "code",
    scope: "openid email profile",
    userStore: new WebStorageStateStore({ store: sessionStorage }),
    automaticSilentRenew: false,
  });
  um.events.addUserLoaded((u) => {
    accessToken = u.access_token;
    notify();
  });
  um.events.addUserUnloaded(() => {
    accessToken = null;
    notify();
  });
  manager = um;
  return um;
}

/**
 * Restore the session on load. In cognito mode this also finishes the hosted sign-in when the page is the
 * OAuth redirect (?code=...&state=...), then returns to /speak.
 */
export async function initAuth() {
  if (AUTH_MODE === "mock") {
    const saved = sessionStorage.getItem(PICK_KEY); // '' after signing out
    const id = saved ?? SEED_USERS[1].id;
    pickedUser = SEED_USERS.find((u) => u.id === id) || null;
    return isSignedIn();
  }
  if (AUTH_MODE === "local") {
    pickedUser =
      LOCAL_USERS.find((u) => u.id === sessionStorage.getItem(PICK_KEY)) ||
      null;
    if (pickedUser && !(await fetchLocalToken())) pickedUser = null;
    return isSignedIn();
  }
  const um = await cognitoManager();
  const params = new URLSearchParams(location.search);
  if (params.has("code") && params.has("state")) {
    const user = await um.signinRedirectCallback();
    accessToken = user.access_token;
    history.replaceState(null, "", "/speak");
  } else {
    const user = await um.getUser();
    accessToken = user && !user.expired ? user.access_token : null;
    if (user?.expired && !(await refreshSession())) accessToken = null;
  }
  return isSignedIn();
}

/** signIn({ provider: 'google' | 'email' }) in cognito mode; signIn({ userId }) in mock and local mode. */
export async function signIn({
  provider,
  userId,
}: { provider?: string; userId?: string } = {}) {
  if (AUTH_MODE === "mock") {
    pickedUser = SEED_USERS.find((u) => u.id === userId) || null;
    if (pickedUser) sessionStorage.setItem(PICK_KEY, pickedUser.id);
    notify();
    return;
  }
  if (AUTH_MODE === "local") {
    if (!(await fetchLocalToken())) {
      throw new Error(
        "The local API did not issue a token. Is the stack running (scripts/local up)?",
      );
    }
    pickedUser = LOCAL_USERS.find((u) => u.id === userId) || LOCAL_USERS[0];
    sessionStorage.setItem(PICK_KEY, pickedUser.id);
    notify();
    return;
  }
  const um = await cognitoManager();
  await um.signinRedirect(
    provider === "google"
      ? { extraQueryParams: { identity_provider: "Google" } }
      : {},
  );
}

export async function signOut() {
  const was = isSignedIn();
  accessToken = null;
  tokenExp = 0;
  pickedUser = null;
  sessionStorage.setItem(PICK_KEY, "");
  if (AUTH_MODE === "cognito" && manager) {
    await manager.removeUser();
    if (was && COGNITO.domain) {
      const q = new URLSearchParams({
        client_id: COGNITO.clientId,
        logout_uri: `${location.origin}/`,
      });
      location.assign(`https://${COGNITO.domain}/logout?${q}`);
      return;
    }
  }
  if (was) notify();
}

/** Try once to get a fresh access token. Resolves to true on success. */
export async function refreshSession(): Promise<boolean> {
  if (AUTH_MODE === "local") return pickedUser ? fetchLocalToken() : false;
  if (AUTH_MODE !== "cognito" || !manager) return false;
  try {
    const user = await manager.signinSilent();
    accessToken = user?.access_token || null;
    return Boolean(accessToken);
  } catch {
    return false;
  }
}

/** Local mode: renew the token shortly before it expires, so calls do not fail and retry. */
export async function ensureFreshToken() {
  if (
    AUTH_MODE === "local" &&
    pickedUser &&
    tokenExp &&
    tokenExp - Date.now() < 30_000
  )
    await fetchLocalToken();
}

export function authHeaders(): Record<string, string> {
  if (AUTH_MODE === "mock")
    return pickedUser ? { "x-dev-user": pickedUser.id } : {};
  return accessToken ? { Authorization: `Bearer ${accessToken}` } : {};
}
