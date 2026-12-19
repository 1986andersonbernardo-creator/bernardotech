const {
  cert,
  getApps,
  initializeApp
} = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");
const { requireFirebaseAdmin } = require("./env");

class AuthenticationError extends Error {
  constructor(message, status, code, firebaseErrorCode) {
    super(message);
    this.name = "AuthenticationError";
    this.status = status;
    this.code = code || "unknown";
    this.firebaseErrorCode = firebaseErrorCode || "unknown";
  }
}

function firebaseServices() {
  // Priorizar variável curta FIREBASE_ADMIN_JSON, preservar compatibilidade com FIREBASE_SERVICE_ACCOUNT_JSON
  let rawAccount;
  try {
    rawAccount = requireFirebaseAdmin();
  } catch (error) {
    console.error("Firebase auth diagnostic.", {
      stage: "missing_environment_variable",
      errorName: error.name || "Error",
      errorCode: error.code || "missing_environment_variable",
      errorStatus: 503
    });
    throw new AuthenticationError(error.message || "A autenticação do servidor não está configurada.", 503, "env_missing", error.code || "missing_environment_variable");
  }

  let serviceAccount;
  try {
    serviceAccount = JSON.parse(rawAccount);
  } catch (parseError) {
    console.error("Firebase auth diagnostic.", {
      stage: "json_parse_error",
      errorName: parseError.name || "Error",
      errorCode: parseError.code || "unknown",
      errorStatus: 503
    });
    throw new AuthenticationError("A credencial do servidor Firebase é inválida.", 503, "json_parse_failed", parseError.code || "unknown");
  }
  if (!serviceAccount.project_id || !serviceAccount.client_email || !serviceAccount.private_key) {
    const missing = [];
    if (!serviceAccount.project_id) missing.push("project_id");
    if (!serviceAccount.client_email) missing.push("client_email");
    if (!serviceAccount.private_key) missing.push("private_key");
    console.error("Firebase auth diagnostic.", {
      stage: "missing_fields",
      missingFields: missing,
      errorName: "AuthenticationError",
      errorStatus: 503
    });
    throw new AuthenticationError("A credencial do servidor Firebase é inválida.", 503, "missing_fields", "missing_required_fields");
  }

  const appName = "taberna-imagekit-api";
  let app = getApps().find((candidate) => candidate.name === appName);
   if (!app) {
    try {
      app = initializeApp({
        credential: cert(serviceAccount),
        projectId: serviceAccount.project_id
      }, appName);
    } catch (error) {
      console.error("Firebase auth diagnostic.", {
        stage: "firebase_init_error",
        errorName: error.name || "Error",
        errorCode: error.code || "unknown",
        errorStatus: 503
      });
      console.error("Could not initialize Firebase Admin.", {
        code: error.code || "unknown",
        name: error.name || "Error"
      });
      throw new AuthenticationError("A credencial do servidor Firebase não pôde ser inicializada.", 503, "init_failed", error.code || "unknown");
    }
  }
  let authService, dbService;
  try {
    authService = getAuth(app);
    dbService = getFirestore(app);
  } catch (error) {
    console.error("Firebase auth diagnostic.", {
      stage: "firebase_services_error",
      errorName: error.name || "Error",
      errorCode: error.code || "unknown",
      errorStatus: 503
    });
    throw new AuthenticationError("A credencial do servidor Firebase não pôde ser inicializada.", 503, "init_failed", error.code || "unknown");
  }
  return {
    auth: authService,
    db: dbService
  };
}

async function requireMenuAdmin(request, getServices = firebaseServices) {
  const authorization = request.headers.authorization || "";
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  if (!match) {
    throw new AuthenticationError("Entre novamente para continuar.", 401);
  }

  const services = getServices();
  let decodedToken;
  try {
    decodedToken = await services.auth.verifyIdToken(match[1], true);
  } catch (error) {
    // Instrumentação: registrar erro verifyIdToken com status consistente
    const isAuthError = new Set([
      "auth/argument-error",
      "auth/id-token-expired",
      "auth/id-token-revoked",
      "auth/invalid-id-token",
      "auth/user-disabled",
      "auth/user-not-found"
    ]).has(error.code);
    const errorStatus = isAuthError ? 401 : 503;
    console.error("Firebase auth diagnostic.", {
      stage: "verify_id_token_error",
      errorName: error.name || "Error",
      errorCode: error.code || "unknown",
      errorStatus: errorStatus
    });
    const invalidTokenCodes = new Set([
      "auth/argument-error",
      "auth/id-token-expired",
      "auth/id-token-revoked",
      "auth/invalid-id-token",
      "auth/user-disabled",
      "auth/user-not-found"
    ]);
    if (invalidTokenCodes.has(error.code)) {
      throw new AuthenticationError("A sessão expirou ou não é válida. Entre novamente.", 401, "verify_token_failed", error.code || "unknown");
    }
    console.error("Could not verify the Firebase ID token.", {
      code: error.code || "unknown",
      name: error.name || "Error"
    });
    throw new AuthenticationError("Não foi possível validar a sessão agora.", 503, "verify_token_failed", error.code || "unknown");
  }

  let membership;
  try {
    membership = await services.db.doc("menu_admins/" + decodedToken.uid).get();
  } catch (error) {
    console.error("Firebase auth diagnostic.", {
      stage: "firestore_membership_error",
      errorName: error.name || "Error",
      errorCode: error.code || "unknown",
      errorStatus: 503
    });
    console.error("Could not verify the menu administrator membership.", {
      code: error.code || "unknown",
      name: error.name || "Error"
    });
    throw new AuthenticationError("Não foi possível verificar a autorização agora.", 503, "firestore_read_failed", error.code || "unknown");
  }
  let isEnabled = false;
  try {
    if (!membership.exists) return false;
    const data = membership.data() || {};
    isEnabled = data.enabled === true;
  } catch (error) {
    console.error("Firebase auth diagnostic.", {
      stage: "membership_data_error",
      errorName: error.name || "Error",
      errorCode: error.code || "unknown",
      errorStatus: 503
    });
    console.error("Could not verify the membership data.", {
      code: error.code || "unknown",
      name: error.name || "Error"
    });
    throw new AuthenticationError("Não foi possível verificar a autorização agora.", 503, "membership_data_error", error.code || "unknown");
  }
  if (!isEnabled) {
    throw new AuthenticationError("Esta conta não tem autorização administrativa.", 403);
  }
  return { uid: decodedToken.uid, db: services.db };
}

module.exports = {
  AuthenticationError,
  firebaseServices,
  requireMenuAdmin
};
