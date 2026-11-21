import { defineConfig } from "prisma/config";

// The app connects through the mssql driver adapter with an Entra token (see src/lib/db.ts).
// Migrations are plain SQL files applied by src/lib/migrate.ts, so no URL is needed here.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // Placeholder used only by offline commands such as `migrate diff`. Nothing connects to it.
  datasource: { url: process.env.DATABASE_URL ?? "sqlserver://localhost:1433;database=kabinet;trustServerCertificate=true" },
});
