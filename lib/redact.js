'use strict';
// Redaksi rahasia terpusat untuk log, error, dan respons.
// Tidak pernah mengembalikan nilai rahasia; hanya penanda [REDACTED].

const SENSITIVE_KEYS = /^(?:appPassword|password|secret|apiKey|api_key|token|accessToken|refreshToken|authorization|siteSecretKey|site_secret_key|encryptedPassword|iv|tag|data)$/i;

function envSecrets() {
  const names = ['ROUTER_API_KEY', 'APP_PASSWORD', 'SITE_SECRET_KEY', 'WORDPRESS_APP_PASSWORD'];
  return names.map((name) => process.env[name]).filter((value) => typeof value === 'string' && value.length >= 4);
}

function redactUrlCredentials(text) {
  return String(text).replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, '$1[REDACTED]@');
}

function redactSecret(input, extraSecrets = []) {
  if (input === null || input === undefined) return input;
  const secrets = [...envSecrets(), ...(Array.isArray(extraSecrets) ? extraSecrets : [])]
    .filter((value) => typeof value === 'string' && value.length >= 4)
    .sort((a, b) => b.length - a.length);
  if (input instanceof Error) {
    return safeError(input, { secrets: extraSecrets });
  }
  if (typeof input === 'string') {
    let output = redactUrlCredentials(input)
      .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 [REDACTED]')
      .replace(/\bAuthorization\s*:\s*[^\r\n]+/gi, 'Authorization: [REDACTED]');
    for (const secret of secrets) {
      output = output.split(secret).join('[REDACTED]');
    }
    return output;
  }
  if (typeof input !== 'object') return input;
  if (Array.isArray(input)) return input.map((value) => redactSecret(value, extraSecrets));
  const output = {};
  for (const [key, value] of Object.entries(input)) {
    if (SENSITIVE_KEYS.test(key)) {
      if (value !== undefined && value !== null && value !== '') output[key] = '[REDACTED]';
      continue;
    }
    output[key] = redactSecret(value, extraSecrets);
  }
  return output;
}

function redactSite(site) {
  if (!site || typeof site !== 'object') return null;
  const { appPassword, ...rest } = site;
  const hasCredential = Boolean(appPassword && (appPassword.iv || appPassword.data || appPassword.tag));
  return { ...rest, hasCredential };
}

function safeError(error, options = {}) {
  const extra = Array.isArray(options.secrets) ? options.secrets : [];
  const raw = options.message
    ?? (typeof error === 'string' ? error : error && typeof error.message === 'string' ? error.message : '')
    ?? '';
  const cleaned = redactSecret(String(raw), extra)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, typeof options.maxLength === 'number' ? options.maxLength : 300);
  return cleaned || 'Terjadi kesalahan.';
}

module.exports = { redactSecret, redactSite, safeError, redactUrlCredentials, SENSITIVE_KEYS };
