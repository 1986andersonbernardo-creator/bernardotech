function loadEnvLocal() {
  const fs = require("node:fs");
  const path = ".env.local";
  if (!fs.existsSync(path)) {
    console.log("ARQUIVO .env.local NÃO ENCONTRADO. Crie a partir do .env.example.");
    process.exit(1);
  }
  const raw = fs.readFileSync(path, "utf8");
  const env = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    env[key] = value;
  }
  return env;
}

const env = loadEnvLocal();
const checks = [];

checks.push({
  name: "IMAGEKIT_PUBLIC_KEY",
  ok: Boolean(env.IMAGEKIT_PUBLIC_KEY && env.IMAGEKIT_PUBLIC_KEY.trim())
});
checks.push({
  name: "IMAGEKIT_PRIVATE_KEY",
  ok: Boolean(env.IMAGEKIT_PRIVATE_KEY && env.IMAGEKIT_PRIVATE_KEY.trim())
});
checks.push({
  name: "IMAGEKIT_URL_ENDPOINT",
  ok: Boolean(env.IMAGEKIT_URL_ENDPOINT && env.IMAGEKIT_URL_ENDPOINT.trim())
});
const fbRaw = env.FIREBASE_ADMIN_JSON || env.FIREBASE_SERVICE_ACCOUNT_JSON;
checks.push({
  name: "FIREBASE_SERVICE_ACCOUNT_JSON / FIREBASE_ADMIN_JSON",
  ok: Boolean(fbRaw && fbRaw.trim())
});
let firebaseJsonOk = false;
let firebaseJsonNote = "";
if (fbRaw && fbRaw.trim()) {
  try {
    const parsed = JSON.parse(fbRaw);
    firebaseJsonOk = Boolean(
      parsed.project_id && parsed.client_email && parsed.private_key
    );
    if (!firebaseJsonOk) {
      firebaseJsonNote = "JSON incompleto (faltam project_id, client_email ou private_key)";
    }
  } catch (e) {
    firebaseJsonOk = false;
    firebaseJsonNote = "JSON inválido (verifique aspas e \\n na private_key)";
  }
}
checks.push({
  name: "Firebase JSON faz parse válido",
  ok: firebaseJsonOk,
  note: firebaseJsonNote
});
checks.push({
  name: "CRON_SECRET",
  ok: Boolean(env.CRON_SECRET && env.CRON_SECRET.trim() && env.CRON_SECRET.length >= 32)
});

let allOk = true;
for (const c of checks) {
  const status = c.ok ? "OK" : "FALTA";
  if (!c.ok) allOk = false;
  let line = `  ${status} - ${c.name}`;
  if (c.note) line += " (" + c.note + ")";
  console.log(line);
}

if (allOk) {
  console.log("\nTodas as variáveis estão configuradas.");
  process.exit(0);
} else {
  console.log("\nAlgumas variáveis estão faltando ou inválidas. Preencha .env.local.");
  process.exit(1);
}
