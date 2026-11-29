import { PrismaMssql } from "@prisma/adapter-mssql";
import { PrismaClient } from "../generated/prisma/client.js";
import { azureCredential } from "./azure.js";
import { env } from "./config.js";

export type Db = PrismaClient;

let client: PrismaClient | undefined;

/**
 * mssql connection settings. In Azure, auth is an Entra token from managed identity (or az login on a
 * developer machine). The local dev stack (docker compose) uses a SQL login to a SQL Server container
 * instead: SQL_USER and SQL_PASSWORD, which are refused in production.
 */
export function sqlConfig(database = env.sqlDatabase) {
  const local = !!process.env.SQL_USER;
  if (local && env.nodeEnv === "production") throw new Error("SQL_USER is for the local dev stack only; production uses managed identity");
  return {
    server: env.sqlServer,
    database,
    port: Number(process.env.SQL_PORT ?? 1433),
    options: { encrypt: true, trustServerCertificate: local },
    authentication: local
      ? { type: "default" as const, options: { userName: process.env.SQL_USER!, password: process.env.SQL_PASSWORD ?? "" } }
      : { type: "token-credential" as const, options: { credential: azureCredential() as never } },
    pool: { max: 10, min: 0, idleTimeoutMillis: 30_000 },
    connectionTimeout: 60_000,
    requestTimeout: 60_000,
  };
}

export function db(): PrismaClient {
  if (!client) {
    const adapter = new PrismaMssql(sqlConfig() as never);
    client = new PrismaClient({ adapter });
  }
  return client;
}

/** For tests: inject a fake client. */
export function setDb(fake: unknown): void {
  client = fake as PrismaClient;
}
