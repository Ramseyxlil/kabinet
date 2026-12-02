import Fastify, { type FastifyInstance } from "fastify";
import helmet from "@fastify/helmet";
import { BASE_DIRECTIVES, loadSitePolicies } from "./lib/sitePolicy.js";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ZodError } from "zod";
import { fixedLimits } from "./lib/config.js";
import { ChecksPausedError } from "./lib/model.js";
import { HttpError, readIdentity } from "./auth.js";
import { accountRoutes } from "./routes/account.js";
import { adminRoutes } from "./routes/admin.js";
import { authRoutes } from "./routes/auth.js";
import { documentRoutes } from "./routes/documents.js";
import { packRoutes } from "./routes/packs.js";
import { personRoutes } from "./routes/persons.js";
import { publicRoutes } from "./routes/public.js";
import { snapRoutes } from "./routes/snaps.js";
import { agentRoutes } from "./routes/agents.js";
import { pilotRoutes } from "./routes/pilot.js";
import { missionControlRoutes } from "./routes/missionControl.js";
import { notificationRoutes } from "./routes/notifications.js";
import { operatorRoutes } from "./routes/operator.js";
import { familyRoutes } from "./routes/family.js";
import { careRoutes } from "./routes/care.js";
import { billingRoutes } from "./routes/billing.js";
import { adminV2Routes } from "./routes/adminV2.js";
import { guestImportRoutes } from "./routes/guestImport.js";
import { translationRoutes } from "./routes/translations.js";
import { askRoutes } from "./routes/ask.js";
import { pharmacyRoutes } from "./routes/pharmacies.js";
import { healthProfileRoutes } from "./routes/healthProfile.js";
import { getControls, setControlsDb } from "./lib/appControls.js";
import { db } from "./lib/db.js";
import { routeForTelemetry, telemetry } from "./lib/telemetry.js";

export const SITE_PAGES = ["privacy", "terms", "delete-account"];

/**
 * A load test from one machine carries x-load-test with the key from Key Vault (secret load-test-key) to
 * skip the per-IP limits. Without that secret in Key Vault (the normal state), nothing skips them.
 */
let loadKey = "";
async function refreshLoadTestKey(): Promise<void> {
  const { getSecret } = await import("./lib/azure.js");
  loadKey = await getSecret("load-test-key").catch(() => "");
  setTimeout(() => void refreshLoadTestKey(), 5 * 60_000).unref?.();
}
const isLoadTest = (h: unknown) => typeof h === "string" && loadKey.length >= 32 && h === loadKey;

export async function buildApp(opts: { logger?: boolean; staticRoot?: string } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ? { level: "info", redact: ["req.headers.authorization"] } : false,
    bodyLimit: 1024 * 1024,
    // One hop: Azure App Service's front end appends the real client address. Trusting every hop let a
    // client set its own X-Forwarded-For and slip past the per-IP limits.
    trustProxy: (_address: string, hop: number) => hop < 1,
    routerOptions: { maxParamLength: 500 },
  });

  await app.register(helmet, {
    contentSecurityPolicy: { useDefaults: false, directives: BASE_DIRECTIVES },
    crossOriginEmbedderPolicy: false,
  });
  // Per-IP limit on the API only. Site pages and their assets are static and cheap, and many Nigerian
  // mobile users share one IP address, so limiting them would block real visitors.
  await app.register(rateLimit, { global: true, max: 120, timeWindow: "1 minute", allowList: (req) => !req.url.startsWith("/api/") || isLoadTest(req.headers["x-load-test"]) });
  void refreshLoadTestKey();
  await app.register(multipart, { limits: { fileSize: fixedLimits.maxPhotoBytes, files: 3, fieldSize: 2000 } });

  app.addHook("onRequest", async (req) => readIdentity(req));

  // Every request reaches Application Insights by its route pattern (never ids, tokens or queries).
  app.addHook("onResponse", async (req, reply) => {
    const t = telemetry();
    if (!t.enabled) return;
    t.request({ method: req.method, route: routeForTelemetry(req.routeOptions?.url, req.url), host: req.hostname, status: reply.statusCode, durationMs: reply.elapsedTime });
  });

  // Maintenance mode: every API call answers 503 except config and health. Admin and approvals keep working.
  setControlsDb(db);
  app.addHook("onRequest", async (req, reply) => {
    const url = req.url.split("?")[0]!;
    if (!url.startsWith("/api/") || url === "/api/config" || url === "/api/health" || url === "/api/admin-config" || url.startsWith("/api/admin/") || url.startsWith("/api/approvals/")) return;
    const c = await getControls().catch(() => null);
    if (c?.maintenance.on) return reply.code(503).header("Retry-After", "600").send({ code: "maintenance", message: c.maintenance.message.en, messages: c.maintenance.message, until: c.maintenance.until });
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ code: err.code, message: err.message });
    if (err instanceof ZodError) return reply.code(400).send({ code: "invalid_request", message: "Some fields are missing or wrong.", issues: err.issues.slice(0, 10) });
    if (err instanceof ChecksPausedError) return reply.code(503).send({ code: "checks_paused", message: "Checks are paused for today. You can still type the NAFDAC number.", canTypeNrn: true });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.code(status).send({ code: (err as { code?: string }).code ?? "bad_request", message: (err as Error).message });
    req.log.error(err);
    telemetry().exception(err, { method: req.method, route: routeForTelemetry(req.routeOptions?.url, req.url) });
    return reply.code(500).send({ code: "server_error", message: "Our server had a problem. Try again in a moment." });
  });

  await app.register(publicRoutes);
  await app.register(authRoutes);
  await app.register(snapRoutes);
  await app.register(accountRoutes);
  await app.register(guestImportRoutes);
  await app.register(translationRoutes);
  await app.register(askRoutes);
  await app.register(pharmacyRoutes);
  await app.register(healthProfileRoutes);
  await app.register(async (s) => personRoutes(s));
  await app.register(async (s) => packRoutes(s));
  await app.register(async (s) => documentRoutes(s));
  await app.register(async (s) => adminRoutes(s));
  await app.register(async (s) => agentRoutes(s));
  await app.register(async (s) => notificationRoutes(s));
  await app.register(async (s) => operatorRoutes(s));
  await app.register(async (s) => familyRoutes(s));
  await app.register(async (s) => careRoutes(s));
  await app.register(async (s) => billingRoutes(s));
  await app.register(async (s) => adminV2Routes(s));
  await app.register(async (s) => pilotRoutes(s));
  await app.register(async (s) => missionControlRoutes(s));

  const root = opts.staticRoot;
  if (root && existsSync(join(root, "site"))) {
    await app.register(fastifyStatic, { root: join(root, "site"), prefix: "/", index: ["index.html"], wildcard: false, decorateReply: true, maxAge: "1h" });
    // Site pages get their own stricter policy: inline code is allowed only by the hashes the build computed.
    const sitePolicies = loadSitePolicies(join(root, "site"));
    // Chosen by path, not by content type: a 304 revalidation has no content type, and its headers
    // replace the cached page's, so it must carry the page policy too.
    app.addHook("onSend", async (req, reply, payload) => {
      const type = String(reply.getHeader("content-type") ?? "");
      if (type && !type.startsWith("text/html")) return payload;
      const path = req.url.split("?")[0]!;
      if (path.startsWith("/api/") || path.startsWith("/admin") || path.startsWith("/approve")) return payload;
      const policy = sitePolicies.get(path) ?? (reply.statusCode === 404 ? sitePolicies.get("404.html") : undefined);
      if (policy) reply.header("Content-Security-Policy", policy);
      return payload;
    });
    for (const page of SITE_PAGES) app.get(`/${page}`, (_req, reply) => reply.sendFile(`${page}.html`));
    // Clinic view and family invites: private links, never cached, indexed or sent on as a referrer.
    for (const page of ["clinic", "join"]) {
      app.get(`/${page}`, (_req, reply) => {
        reply.header("Cache-Control", "no-store");
        reply.header("Referrer-Policy", "no-referrer");
        reply.header("X-Robots-Tag", "noindex");
        return reply.sendFile(`${page}.html`);
      });
    }
    if (existsSync(join(root, "admin"))) {
      await app.register(fastifyStatic, { root: join(root, "admin"), prefix: "/admin/", decorateReply: false, maxAge: "1h" });
      app.get("/admin", (_req, reply) => reply.redirect("/admin/"));
      // Approval links from email open a confirmation page; it never decides on GET.
      const approvePage = (_req: unknown, reply: { header(k: string, v: string): unknown; sendFile(f: string, r: string): unknown }) => {
        reply.header("Cache-Control", "no-store");
        reply.header("Referrer-Policy", "no-referrer");
        reply.header("X-Robots-Tag", "noindex");
        return reply.sendFile("approve.html", join(root, "admin"));
      };
      app.get("/approve/", approvePage as never);
      app.get("/approve/:token", approvePage as never);
    }
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/")) return reply.code(404).send({ code: "not_found", message: "Not found" });
      if (req.url.startsWith("/admin/")) return reply.sendFile("index.html", join(root, "admin"));
      return reply.code(404).sendFile("404.html");
    });
  }
  return app;
}
