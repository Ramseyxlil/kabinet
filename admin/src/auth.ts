import type { AccountInfo, PublicClientApplication } from "@azure/msal-browser";

// Microsoft's sign-in library is the largest part of Mission control. It is fetched alongside the
// sign-in settings instead of inside the main bundle, so the page code parses first.
const msal = () => import("@azure/msal-browser");

type AdminConfig = { tenantId: string; clientId: string; scope: string; local?: boolean };

let pca: PublicClientApplication | undefined;
let cfg: AdminConfig | undefined;

/** `redirectPath` is /admin/ for the dashboard and /approve/ for approval links from email. */
// Playwright sets this before the page loads, to test the pages without a Microsoft sign-in.
// It changes nothing on the server: every API call is still checked there.
const testMode = typeof window !== "undefined" && (window as unknown as { __kabinetAdminTest?: boolean }).__kabinetAdminTest === true;

export async function initAuth(redirectPath = "/admin/"): Promise<AccountInfo | null> {
  if (testMode) return { name: "Test admin", username: "owner@example.org" } as AccountInfo;
  const lib = msal();
  cfg = (await (await fetch("/api/admin-config")).json()) as AdminConfig;
  // Local dev stack: no Microsoft sign-in; the API accepts the local owner token only in that mode.
  if (cfg.local) return { name: "Local owner", username: "owner@localhost" } as AccountInfo;
  const { PublicClientApplication } = await lib;
  pca = new PublicClientApplication({
    auth: { clientId: cfg.clientId, authority: `https://login.microsoftonline.com/${cfg.tenantId}`, redirectUri: `${location.origin}${redirectPath}` },
    cache: { cacheLocation: "sessionStorage" },
  });
  await pca.initialize();
  const res = await pca.handleRedirectPromise();
  if (res?.account) pca.setActiveAccount(res.account);
  // Back to the exact page (for example /approve/<token>?d=approve) that started the sign-in.
  const back = sessionStorage.getItem("kabinet-return");
  if (res && back && back !== location.href) {
    sessionStorage.removeItem("kabinet-return");
    location.replace(back);
    return new Promise(() => undefined);
  }
  const acct = pca.getActiveAccount() ?? pca.getAllAccounts()[0] ?? null;
  if (acct) pca.setActiveAccount(acct);
  return acct;
}

export async function signIn(fresh = false): Promise<void> {
  if (cfg?.local) return;
  sessionStorage.setItem("kabinet-return", location.href);
  await pca!.loginRedirect({ scopes: [cfg!.scope], ...(fresh ? { prompt: "login" } : {}) });
}

export async function signOut(): Promise<void> {
  if (cfg?.local) return;
  await pca!.logoutRedirect({ postLogoutRedirectUri: `${location.origin}/admin/` });
}

async function tokens(): Promise<{ access: string; id: string }> {
  if (testMode) return { access: "test", id: "test" };
  if (cfg?.local) return { access: "local-owner", id: "local-owner" };
  const account = pca!.getActiveAccount();
  if (!account) throw new Error("not signed in");
  try {
    const r = await pca!.acquireTokenSilent({ scopes: [cfg!.scope], account });
    return { access: r.accessToken, id: r.idToken };
  } catch (e) {
    if (e instanceof (await msal()).InteractionRequiredAuthError) {
      sessionStorage.setItem("kabinet-return", location.href);
      await pca!.acquireTokenRedirect({ scopes: [cfg!.scope], account });
    }
    throw e;
  }
}

export async function token(): Promise<string> {
  return (await tokens()).access;
}

/** Calls the API. Sensitive actions need a sign-in from the last 30 minutes; the page then asks Microsoft again. */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const t = await tokens();
  const r = await fetch(path, {
    ...init,
    headers: { Authorization: `Bearer ${t.access}`, "x-id-token": t.id, ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) },
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && (data as { code?: string }).code === "reauth_required") {
    if (confirm("For safety, please sign in to Microsoft again to do this.")) await signIn(true);
    throw new Error("Please sign in again, then try once more.");
  }
  if (!r.ok) throw new Error((data as { message?: string }).message ?? `HTTP ${r.status}`);
  return data as T;
}
