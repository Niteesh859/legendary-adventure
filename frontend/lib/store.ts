// Saved settings are per user and per organization: adcuesta:<userId>:<orgId>:<key>. Nothing is saved until
// lib/org.ts sets the scope after sign-in.

let storeScope: string | null = null;
export function setStoreScope(scope: string | null) {
  storeScope = scope;
}

export const store = {
  get<T>(key: string, fallback: T): T {
    if (!storeScope) return fallback;
    try {
      const v = localStorage.getItem(`adcuesta:${storeScope}:${key}`);
      return v ? JSON.parse(v) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown) {
    if (!storeScope) return;
    try {
      localStorage.setItem(
        `adcuesta:${storeScope}:${key}`,
        JSON.stringify(value),
      );
    } catch {
      /* storage full or disabled */
    }
  },
};
