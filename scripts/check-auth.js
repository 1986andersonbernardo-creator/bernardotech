function loadEnvLocal() {
  const fs = require("node:fs");
  const path = ".env.local";
  if (!fs.existsSync(path)) return {};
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
for (const [key, value] of Object.entries(env)) process.env[key] = value;

const { firebaseServices } = require("../server/firebase-admin");

async function main() {
  try {
    const services = firebaseServices();
    console.log("OK: Firebase Admin inicializado com sucesso.");
    process.exit(0);
  } catch (error) {
    const msg = (error.message || "").toLowerCase();
    if (msg.includes("json") || msg.includes("credencial") || msg.includes("configuração")) {
      console.log("ERRO: Credencial do Firebase inválida ou ausente. Verifique .env.local.");
    } else if (msg.includes("jose") || msg.includes("require_esm") || msg.includes("esm")) {
      console.log("ERRO: Incompatibilidade de módulo (jose/ESM). Verifique o override no package.json.");
    } else {
      console.log("ERRO: " + (error.message || "Falha ao inicializar o Firebase Admin."));
    }
    process.exit(1);
  }
}

main();
