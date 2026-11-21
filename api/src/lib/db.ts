import { PrismaMssql } from "@prisma/adapter-mssql";
import { PrismaClient } from "../generated/prisma/client.js";
import { azureCredential } from "./azure.js";
import { env } from "./config.js";

export type Db = PrismaClient;

let client: PrismaClient | undefined;

/** mssql connection settings. Auth is an Entra token from managed identity (or az login locally). */
export function sqlConfig() {
  return {
    server: env.sqlServer,
    database: env.sqlDatabase,
    port: 1433,
    options: { encrypt: true, trustServerCertificate: false },
    authentication: {
      type: "token-credential" as const,
      options: { credential: azureCredential() as never },
    },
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
