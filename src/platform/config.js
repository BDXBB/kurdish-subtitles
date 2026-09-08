(function (global) {
  const Platform = global.KurdishPlatform || {};

  Platform.CLIENT = 'extension';
  Platform.DEFAULT_API_BASE = 'https://kurdishsub.bdxhq.com';
  Platform.STORAGE_SCHEMA_VERSION = 1;
  Platform.PREMIUM_ENABLED = false;

  Platform.storageKeys = {
    apiBase: 'API_BASE_URL',
    installationId: 'INSTALLATION_ID',
    installationSecret: 'INSTALLATION_SECRET',
    recoveryCode: 'RECOVERY_CODE',
    pendingOrderId: 'PENDING_ORDER_ID',
    licenseSnapshot: 'LICENSE_SNAPSHOT',
    clientConfig: 'CLIENT_CONFIG',
    versionInfo: 'VERSION_INFO',
    maintenance: 'MAINTENANCE_MODE',
    forceUpdate: 'FORCE_UPDATE',
    authErrorCode: 'AUTH_ERROR_CODE',
    authRevoked: 'AUTH_REVOKED',
    schemaVersion: 'STORAGE_SCHEMA_VERSION',
    serverTranslateEnabled: 'SERVER_TRANSLATE_ENABLED',
    clientFallbackEnabled: 'CLIENT_FALLBACK_ENABLED',
  };

  Platform.authRecoverableCodes = new Set(['unknown_installation']);

  Platform.AI_FETCH_ALLOWLIST = [
    'https://translate.googleapis.com',
    'https://translation.googleapis.com',
    'https://g4f.dev',
    'https://g4f.space',
    'https://image.pollinations.ai',
    'https://text.pollinations.ai',
    'https://api.openai.com',
    'https://generativelanguage.googleapis.com',
  ];

  global.KurdishPlatform = Platform;
})(typeof self !== 'undefined' ? self : globalThis);
