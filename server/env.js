const REQUIRED_IMAGEKIT = [
  "IMAGEKIT_PUBLIC_KEY",
  "IMAGEKIT_PRIVATE_KEY",
  "IMAGEKIT_URL_ENDPOINT"
];
const REQUIRED_FIREBASE_ALTERNATIVES = [
  "FIREBASE_SERVICE_ACCOUNT_JSON",
  "FIREBASE_ADMIN_JSON"
];
const REQUIRED_CRON = ["CRON_SECRET"];

function missingKeys(keys, env = process.env) {
  return keys.filter((key) => {
    const value = env[key];
    return value === undefined || value === null || String(value).trim() === "";
  });
}

function validateEnv(env = process.env) {
  const problems = [];

  const missingImageKit = missingKeys(REQUIRED_IMAGEKIT, env);
  if (missingImageKit.length) {
    problems.push(...missingImageKit.map((key) => `Configuração ausente: ${key}`));
  }

  const missingFirebase = missingKeys(REQUIRED_FIREBASE_ALTERNATIVES, env);
  if (missingFirebase.length === REQUIRED_FIREBASE_ALTERNATIVES.length) {
    problems.push("Configuração ausente: FIREBASE_SERVICE_ACCOUNT_JSON ou FIREBASE_ADMIN_JSON");
  }

  const missingCron = missingKeys(REQUIRED_CRON, env);
  if (missingCron.length) {
    problems.push(...missingCron.map((key) => `Configuração ausente: ${key}`));
  }

  return {
    ok: problems.length === 0,
    problems
  };
}

function requireImageKit(env = process.env) {
  const missing = missingKeys(REQUIRED_IMAGEKIT, env);
  if (missing.length) {
    const error = new Error(`Configuração ausente: ${missing[0]}`);
    error.status = 503;
    error.code = "missing_environment_variable";
    throw error;
  }
}

function requireFirebaseAdmin(env = process.env) {
  const candidates = [
    env.FIREBASE_ADMIN_JSON,
    env.FIREBASE_SERVICE_ACCOUNT_JSON
  ];
  for (const raw of candidates) {
    if (raw && String(raw).trim() !== "") {
      return raw;
    }
  }
  const error = new Error("Configuração ausente: FIREBASE_SERVICE_ACCOUNT_JSON ou FIREBASE_ADMIN_JSON");
  error.status = 503;
  error.code = "missing_environment_variable";
  throw error;
}

module.exports = {
  validateEnv,
  requireImageKit,
  requireFirebaseAdmin,
  REQUIRED_IMAGEKIT,
  REQUIRED_FIREBASE_ALTERNATIVES,
  REQUIRED_CRON
};
