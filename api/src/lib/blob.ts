import { BlobSASPermissions, BlobServiceClient, generateBlobSASQueryParameters, SASProtocol, type UserDelegationKey } from "@azure/storage-blob";
import { azureCredential } from "./azure.js";
import { env } from "./config.js";

export type Container = "pack-photos" | "doc-photos" | "voice" | "share-cards" | "leaflets" | "exports";

export interface BlobStore {
  put(container: Container, path: string, data: Buffer, contentType: string): Promise<void>;
  get(container: Container, path: string): Promise<Buffer | null>;
  exists(container: Container, path: string): Promise<boolean>;
  remove(container: Container, path: string): Promise<void>;
  /** Short-lived read URL. */
  readUrl(container: Container, path: string, minutes?: number): Promise<string>;
}

class AzureBlobStore implements BlobStore {
  private svc = new BlobServiceClient(`https://${env.storageAccount}.blob.core.windows.net`, azureCredential());
  private udk: { key: UserDelegationKey; until: number } | undefined;

  private client(c: Container, p: string) {
    return this.svc.getContainerClient(c).getBlockBlobClient(p);
  }
  async put(c: Container, p: string, data: Buffer, contentType: string) {
    await this.client(c, p).uploadData(data, { blobHTTPHeaders: { blobContentType: contentType } });
  }
  async get(c: Container, p: string) {
    try {
      return await this.client(c, p).downloadToBuffer();
    } catch (e) {
      if ((e as { statusCode?: number }).statusCode === 404) return null;
      throw e;
    }
  }
  async exists(c: Container, p: string) {
    return this.client(c, p).exists();
  }
  async remove(c: Container, p: string) {
    await this.client(c, p).deleteIfExists();
  }
  private async delegationKey(minMs = 60 * 60 * 1000): Promise<UserDelegationKey> {
    const now = Date.now();
    if (this.udk && this.udk.until - now > minMs) return this.udk.key;
    const starts = new Date(now - 5 * 60 * 1000);
    // A SAS cannot outlive its delegation key, so long links get a key that lasts long enough (max 7 days).
    const expires = new Date(now + Math.min(7 * 24 * 60 * 60 * 1000, Math.max(24 * 60 * 60 * 1000, minMs + 60 * 60 * 1000)));
    const key = await this.svc.getUserDelegationKey(starts, expires);
    this.udk = { key, until: expires.getTime() };
    return key;
  }
  async readUrl(c: Container, p: string, minutes = 15) {
    const key = await this.delegationKey(minutes * 60 * 1000 + 5 * 60 * 1000);
    const sas = generateBlobSASQueryParameters(
      {
        containerName: c,
        blobName: p,
        permissions: BlobSASPermissions.parse("r"),
        startsOn: new Date(Date.now() - 2 * 60 * 1000),
        expiresOn: new Date(Date.now() + minutes * 60 * 1000),
        protocol: SASProtocol.Https,
      },
      key,
      env.storageAccount,
    ).toString();
    return `${this.client(c, p).url}?${sas}`;
  }
}

/** In-memory store for tests and local runs without Azure. */
export class MemoryBlobStore implements BlobStore {
  data = new Map<string, { data: Buffer; type: string }>();
  async put(c: Container, p: string, data: Buffer, type: string) {
    this.data.set(`${c}/${p}`, { data, type });
  }
  async get(c: Container, p: string) {
    return this.data.get(`${c}/${p}`)?.data ?? null;
  }
  async exists(c: Container, p: string) {
    return this.data.has(`${c}/${p}`);
  }
  async remove(c: Container, p: string) {
    this.data.delete(`${c}/${p}`);
  }
  async readUrl(c: Container, p: string) {
    return `memory://${c}/${p}`;
  }
}

let store: BlobStore | undefined;
export function blobs(): BlobStore {
  store ??= new AzureBlobStore();
  return store;
}
export function setBlobStore(s: BlobStore): void {
  store = s;
}
