import { InteractionRequiredAuthError, PublicClientApplication, type AccountInfo } from "@azure/msal-browser";

type AdminConfig = { tenantId: string; clientId: string; scope: string };

let pca: PublicClientApplication | undefined;
let cfg: AdminConfig | undefined;

export async function initAuth(): Promise<AccountInfo | null> {
  cfg = (await (await fetch("/api/admin-config")).json()) as AdminConfig;
  pca = new PublicClientApplication({
    auth: { clientId: cfg.clientId, authority: `https://login.microsoftonline.com/${cfg.tenantId}`, redirectUri: `${location.origin}/admin/` },
    cache: { cacheLocation: "sessionStorage" },
  });
  await pca.initialize();
  const res = await pca.handleRedirectPromise();
  if (res?.account) pca.setActiveAccount(res.account);
  const acct = pca.getActiveAccount() ?? pca.getAllAccounts()[0] ?? null;
  if (acct) pca.setActiveAccount(acct);
  return acct;
}

export async function signIn(): Promise<void> {
  await pca!.loginRedirect({ scopes: [cfg!.scope] });
}

export async function signOut(): Promise<void> {
  await pca!.logoutRedirect({ postLogoutRedirectUri: `${location.origin}/admin/` });
}

export async function token(): Promise<string> {
  const account = pca!.getActiveAccount();
  if (!account) throw new Error("not signed in");
  try {
    return (await pca!.acquireTokenSilent({ scopes: [cfg!.scope], account })).accessToken;
  } catch (e) {
    if (e instanceof InteractionRequiredAuthError) await pca!.acquireTokenRedirect({ scopes: [cfg!.scope], account });
    throw e;
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(path, {
    ...init,
    headers: { Authorization: `Bearer ${await token()}`, ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) },
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as { message?: string }).message ?? `HTTP ${r.status}`);
  return data as T;
}
