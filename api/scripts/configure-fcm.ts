// Connects the FCM v1 service account (Key Vault secret `fcm-service-account`) to Azure Notification Hubs.
// The key is read in memory and sent to Azure Resource Manager; it is never written to disk.
//   SUB=... RG=<resource-group> NH_NAMESPACE=nh-kabinet-xxxx KV=kv-kabinet-xxxx tsx scripts/configure-fcm.ts
import { DefaultAzureCredential } from "@azure/identity";
import { SecretClient } from "@azure/keyvault-secrets";

const { SUB, RG = "<resource-group>", NH_NAMESPACE, KV, HUB = "kabinet" } = process.env;

async function main() {
  if (!SUB || !NH_NAMESPACE || !KV) throw new Error("set SUB, NH_NAMESPACE and KV");
  const cred = new DefaultAzureCredential();
  const secret = await new SecretClient(`https://${KV}.vault.azure.net/`, cred).getSecret("fcm-service-account");
  const sa = JSON.parse(secret.value!) as { client_email: string; private_key: string; project_id: string };
  const token = (await cred.getToken("https://management.azure.com/.default"))!.token;
  const url = `https://management.azure.com/subscriptions/${SUB}/resourceGroups/${RG}/providers/Microsoft.NotificationHubs/namespaces/${NH_NAMESPACE}/notificationHubs/${HUB}?api-version=2023-10-01-preview`;
  const current = (await (await fetch(url, { headers: { Authorization: `Bearer ${token}` } })).json()) as { location: string };
  const r = await fetch(url, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ location: current.location, properties: { fcmV1Credential: { properties: { clientEmail: sa.client_email, privateKey: sa.private_key, projectId: sa.project_id } } } }),
  });
  const body = await r.text();
  if (!r.ok) throw new Error(`Notification Hubs ${r.status}: ${body.slice(0, 300)}`);
  console.log(`FCM v1 credential set on ${NH_NAMESPACE}/${HUB} for project ${sa.project_id}`);
}

main().catch((e) => {
  console.error(String(e).slice(0, 400));
  process.exit(1);
});
