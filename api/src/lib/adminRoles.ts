// Admin roles with least privilege. Owners (the admin-emails and admin-oids secrets) may use every
// admin path. A Pharmacist may only see and sign off rules. Support may look people up and answer
// tickets, but never sees health data, money, flags or rules.
export type AdminRole = "owner" | "pharmacist" | "support";

const ROLE_PATHS: Record<Exclude<AdminRole, "owner">, Array<{ method?: string; path: RegExp }>> = {
  // Pharmacists also review translations: safety text in Yoruba, Hausa and Igbo needs a clinical eye.
  pharmacist: [{ path: /^\/api\/admin\/me$/ }, { path: /^\/api\/admin\/v2\/me$/ }, { path: /^\/api\/admin\/v2\/rules(\/|$)/ }, { path: /^\/api\/admin\/v2\/translations(\/|$)/ }],
  support: [
    { path: /^\/api\/admin\/me$/ },
    { path: /^\/api\/admin\/v2\/me$/ },
    { method: "GET", path: /^\/api\/admin\/v2\/today$/ },
    { method: "GET", path: /^\/api\/admin\/v2\/users\/[^/]+$/ },
    { method: "GET", path: /^\/api\/admin\/users(\/[^/]+)?$/ },
    { path: /^\/api\/admin\/v2\/support(\/|$)/ },
    { method: "GET", path: /^\/api\/admin\/v2\/errors$/ },
    { method: "GET", path: /^\/api\/admin\/v2\/quality$/ },
    { method: "GET", path: /^\/api\/admin\/deletion-requests$/ },
  ],
};

export function roleAllows(role: AdminRole, method: string, url: string): boolean {
  if (role === "owner") return true;
  const path = url.split("?")[0]!;
  return ROLE_PATHS[role].some((r) => r.path.test(path) && (!r.method || r.method === method));
}
