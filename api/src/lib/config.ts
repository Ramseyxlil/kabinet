// Runtime settings come from App Service app settings (non-secret endpoints)
// and Key Vault (secrets and tunable limits). Nothing secret is read from env.

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  port: Number(process.env.PORT ?? 8080),
  keyVaultUrl: process.env.KEY_VAULT_URL ?? "",
  sqlServer: process.env.SQL_SERVER ?? "",
  sqlDatabase: process.env.SQL_DATABASE ?? "kabinet",
  storageAccount: process.env.STORAGE_ACCOUNT ?? "",
  openAiEndpoint: process.env.OPENAI_ENDPOINT ?? "",
  openAiDeployment: process.env.OPENAI_DEPLOYMENT ?? "gpt-4.1-mini",
  speechEndpoint: process.env.SPEECH_ENDPOINT ?? "",
  speechRegion: process.env.SPEECH_REGION ?? "southafricanorth",
  speechResourceId: process.env.SPEECH_RESOURCE_ID ?? "",
  acsEndpoint: process.env.ACS_ENDPOINT ?? "",
  acsEmailSender: process.env.ACS_EMAIL_SENDER ?? "",
  /** Every email carries this Reply-To, so replies reach the owner rather than the sending address. */
  emailReplyTo: process.env.EMAIL_REPLY_TO ?? "abdulrafiu@izusoft.tech",
  entraTenantId: process.env.ENTRA_TENANT_ID ?? "",
  entraAdminClientId: process.env.ENTRA_ADMIN_CLIENT_ID ?? "",
  publicBaseUrl: process.env.PUBLIC_BASE_URL ?? "http://localhost:8080",
  otpSmsEnabled: (process.env.OTP_SMS_ENABLED ?? "false") === "true",
  playStoreUrl: process.env.PLAY_STORE_URL ?? "",
  /** The public credit on the site, the app's About screen and the README. */
  brandCredit: process.env.BRAND_CREDIT || "Built by Stonfa Labs",
  /** Link to the source code, shown in the app's About screen when set. */
  sourceUrl: process.env.SOURCE_URL ?? "",
  staticRoot: process.env.STATIC_ROOT ?? "",
};

export const isProd = env.nodeEnv === "production";

/** Limits that do not change at runtime. Tunable limits live in Key Vault (see limits.ts). */
export const fixedLimits = {
  maxPhotoBytes: 6 * 1024 * 1024,
  maxBodyBytes: 14 * 1024 * 1024,
  otpTtlMs: 5 * 60 * 1000,
  otpMaxAttempts: 5,
  otpPerIdentityPerHour: 5,
  otpPerIpPerHour: 20,
  accessTokenTtlSec: 60 * 60,
  refreshTokenTtlDays: 90,
  consentVersion: "2026-11-21",
};
