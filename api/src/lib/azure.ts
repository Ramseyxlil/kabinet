import { DefaultAzureCredential, type TokenCredential } from "@azure/identity";
import { SecretClient } from "@azure/keyvault-secrets";
import { env } from "./config.js";

let credential: TokenCredential | undefined;

/** Managed identity in Azure, Azure CLI login on a developer machine. */
export function azureCredential(): TokenCredential {
  credential ??= new DefaultAzureCredential();
  return credential;
}

let secretClient: SecretClient | undefined;
function secrets(): SecretClient {
  if (!env.keyVaultUrl) throw new Error("KEY_VAULT_URL is not set");
  secretClient ??= new SecretClient(env.keyVaultUrl, azureCredential());
  return secretClient;
}

const cache = new Map<string, { value: string; at: number }>();
const overrides = new Map<string, string>();

/** For tests: set a secret value without Key Vault. */
export function setSecretOverride(name: string, value: string): void {
  overrides.set(name, value);
}

/** Reads a Key Vault secret with a short in-memory cache. */
export async function getSecret(name: string, maxAgeMs = 10 * 60 * 1000): Promise<string> {
  const o = overrides.get(name);
  if (o !== undefined) return o;
  const hit = cache.get(name);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.value;
  const res = await secrets().getSecret(name);
  const value = res.value ?? "";
  cache.set(name, { value, at: Date.now() });
  return value;
}

export async function setSecret(name: string, value: string): Promise<void> {
  if (overrides.has(name)) {
    overrides.set(name, value);
    return;
  }
  await secrets().setSecret(name, value);
  cache.set(name, { value, at: Date.now() });
}
