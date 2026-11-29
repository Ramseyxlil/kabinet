// Runs a Firebase Test Lab Robo test of a release APK on physical phones common in Nigeria
// (Infinix SMART 8, TECNO SPARK Go 2024, Samsung Galaxy A05s) and prints the outcome per phone.
// Uses the Google sign-in of the local Firebase CLI (firebase login) and the Firebase project in FIREBASE_PROJECT.
//   node app/tool/testlab_robo.cjs path/to/kabinet-x.y.z-universal.apk
const fs = require("fs");
const path = require("path");
const root = path.join(process.env.APPDATA || path.join(process.env.HOME, ".config"), "npm", "node_modules", "firebase-tools", "lib");
const auth = require(path.join(root, "auth.js"));
const apiv2 = require(path.join(root, "apiv2.js"));
const { requireAuth } = require(path.join(root, "requireAuth.js"));

const PROJECT = process.env.FIREBASE_PROJECT;
if (!PROJECT) throw new Error("set FIREBASE_PROJECT to your Firebase project id");
const DEVICES = [
  { androidModelId: "Infinix-X6525", androidVersionId: "33", locale: "en", orientation: "portrait" },
  { androidModelId: "TECNO-BG6", androidVersionId: "33", locale: "en", orientation: "portrait" },
  { androidModelId: "a05s", androidVersionId: "35", locale: "en", orientation: "portrait" },
];

(async () => {
  const apk = process.argv[2];
  if (!apk || !fs.existsSync(apk)) throw new Error("give the APK path");
  const account = auth.getGlobalDefaultAccount();
  await requireAuth({ user: account.user, tokens: account.tokens });
  const token = await apiv2.getAccessToken();
  const h = { authorization: `Bearer ${token}`, "x-goog-user-project": PROJECT };
  const json = async (url, opts = {}) => {
    const r = await fetch(url, { ...opts, headers: { ...h, "content-type": "application/json", ...(opts.headers || {}) } });
    const t = await r.text();
    if (!r.ok) throw new Error(`${r.status} ${t.slice(0, 400)}`);
    return JSON.parse(t);
  };
  const settings = await json(`https://toolresults.googleapis.com/toolresults/v1beta3/projects/${PROJECT}:initializeSettings`, { method: "POST", body: "{}" });
  const bucket = settings.defaultBucket;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const name = `apps/${stamp}-${path.basename(apk)}`;
  const up = await fetch(`https://storage.googleapis.com/upload/storage/v1/b/${bucket}/o?uploadType=media&name=${encodeURIComponent(name)}`, { method: "POST", headers: { ...h, "content-type": "application/vnd.android.package-archive" }, body: fs.readFileSync(apk) });
  if (!up.ok) throw new Error(`upload ${up.status} ${(await up.text()).slice(0, 300)}`);
  console.log(`uploaded gs://${bucket}/${name}`);
  const matrix = await json(`https://testing.googleapis.com/v1/projects/${PROJECT}/testMatrices`, {
    method: "POST",
    body: JSON.stringify({
      testSpecification: { androidRoboTest: { appApk: { gcsPath: `gs://${bucket}/${name}` }, maxDepth: 50, maxSteps: 400 }, testTimeout: "420s" },
      environmentMatrix: { androidDeviceList: { androidDevices: DEVICES } },
      resultStorage: { googleCloudStorage: { gcsPath: `gs://${bucket}/results/${stamp}/` } },
    }),
  });
  console.log(`matrix ${matrix.testMatrixId} started`);
  let m = matrix;
  for (let i = 0; i < 120 && !["FINISHED", "ERROR", "INVALID"].includes(m.state); i++) {
    await new Promise((r) => setTimeout(r, 30000));
    m = await json(`https://testing.googleapis.com/v1/projects/${PROJECT}/testMatrices/${matrix.testMatrixId}`);
    console.log(`  ${new Date().toISOString().slice(11, 19)} ${m.state}`);
  }
  console.log(`matrix state ${m.state}, outcome ${m.outcomeSummary ?? "unknown"}${m.invalidMatrixDetails ? `, ${m.invalidMatrixDetails}` : ""}`);
  for (const e of m.testExecutions || []) {
    const d = e.environment?.androidDevice ?? {};
    console.log(`  ${d.androidModelId} API ${d.androidVersionId}: ${e.state}${e.testDetails?.errorMessage ? ` (${e.testDetails.errorMessage})` : ""}`);
  }
  const results = m.resultStorage?.toolResultsExecution;
  if (results) console.log(`results: https://console.firebase.google.com/project/${PROJECT}/testlab/histories/${results.historyId}/matrices/${results.executionId}`);
  process.exit(m.outcomeSummary === "SUCCESS" ? 0 : 1);
})().catch((e) => {
  console.error("ERR", e.message);
  process.exit(2);
});
