/** In-memory UI state, view caching, non-sensitive remembered accounts, formatting helpers, and validators. */

const REMEMBERED_ACCOUNTS_KEY = "bravebank_remembered_accounts";
const ACCESS_PREF_KEY = "bravebank_access_pref";
const MAX_REMEMBERED_ACCOUNTS = 6;

export const appState = {
  user: null,
  accessToken: null,
  csrfToken: null,
  dashboard: null,
  banks: [],
  billProviders: null,
  activeView: "dashboard",
  hideBalance: false,
  pendingRegistration: null,
  isLocked: false,
  keepSignedIn: false,
  viewHistory: [],
  cache: {},
};

export function getCachedEntry(key, maxAgeMs = 30000) {
  const entry = appState.cache[key];
  if (!entry) return null;
  const age = Date.now() - entry.fetchedAt;
  return {
    data: entry.data,
    isFresh: age <= maxAgeMs,
    fetchedAt: entry.fetchedAt,
  };
}

export function setCachedEntry(key, data) {
  appState.cache[key] = {
    data,
    fetchedAt: Date.now(),
  };
  return data;
}

export function invalidateCache(...keys) {
  for (const key of keys) {
    delete appState.cache[key];
  }
}

export function invalidateFinancialCaches() {
  invalidateCache(
    "dashboard",
    "account",
    "transactions",
    "savings",
    "cards",
    "notifications",
    "billHistory",
    "beneficiaries"
  );
  appState.dashboard = null;
}

export function clearAuthState() {
  appState.user = null;
  appState.accessToken = null;
  appState.csrfToken = null;
  appState.dashboard = null;
  appState.banks = [];
  appState.billProviders = null;
  appState.activeView = "dashboard";
  appState.isLocked = false;
  appState.viewHistory = [];
  appState.cache = {};
}

export function getAccessPreference() {
  try {
    const val = window.localStorage.getItem(ACCESS_PREF_KEY);
    return val === "keep_signed_in" ? "keep_signed_in" : "require_password";
  } catch {
    return "require_password";
  }
}

export function setAccessPreference(pref) {
  const normalized = pref === "keep_signed_in" ? "keep_signed_in" : "require_password";
  appState.keepSignedIn = normalized === "keep_signed_in";
  try {
    window.localStorage.setItem(ACCESS_PREF_KEY, normalized);
  } catch {
    // Ignore storage restrictions
  }
  return normalized;
}

export function maskEmailClient(email) {
  const clean = String(email || "").trim().toLowerCase();
  if (!clean.includes("@")) return clean;
  const [local, domain] = clean.split("@", 2);
  if (local.length <= 1) return `${local}***@${domain}`;
  if (local.length === 2) return `${local[0]}***${local[1]}@${domain}`;
  return `${local.slice(0, 2)}***${local.slice(-1)}@${domain}`;
}

export function formatPhoneLocal(phone) {
  const clean = String(phone || "").trim();
  if (clean.startsWith("+234") && clean.length === 14) {
    return `0${clean.slice(4)}`;
  }
  return clean;
}

export function maskPhoneDisplay(phone) {
  const local = formatPhoneLocal(phone);
  if (local.length >= 11) {
    return `${local.slice(0, 4)} ••• ${local.slice(-4)}`;
  }
  return local;
}

export function getRememberedAccounts() {
  try {
    const raw = window.localStorage.getItem(REMEMBERED_ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.phoneNumber === "string" && item.phoneNumber.trim())
      .map((item) => ({
        phoneNumber: String(item.phoneNumber),
        firstName: String(item.firstName || ""),
        surname: String(item.surname || ""),
        maskedEmail: String(item.maskedEmail || ""),
        accountNumber: String(item.accountNumber || ""),
        lastUsedAt: Number(item.lastUsedAt || 0),
      }))
      .sort((a, b) => b.lastUsedAt - a.lastUsedAt);
  } catch {
    return [];
  }
}

/**
 * Stores ONLY non-sensitive account identifiers for quick account switching.
 * Never persists passwords, PINs, balances, or auth tokens.
 */
export function rememberAccount(user) {
  if (!user || !user.phone_number) return;
  try {
    const existing = getRememberedAccounts().filter(
      (item) => item.phoneNumber !== user.phone_number
    );
    const entry = {
      phoneNumber: String(user.phone_number),
      firstName: String(user.first_name || ""),
      surname: String(user.surname || ""),
      maskedEmail: user.email ? maskEmailClient(user.email) : "",
      accountNumber: String(user.account_number || ""),
      lastUsedAt: Date.now(),
    };
    const next = [entry, ...existing].slice(0, MAX_REMEMBERED_ACCOUNTS);
    window.localStorage.setItem(REMEMBERED_ACCOUNTS_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent("bravebank:remembered-accounts-changed"));
  } catch {
    // Ignore storage restrictions
  }
}

export function removeRememberedAccount(phoneNumber) {
  try {
    const next = getRememberedAccounts().filter((item) => item.phoneNumber !== phoneNumber);
    window.localStorage.setItem(REMEMBERED_ACCOUNTS_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent("bravebank:remembered-accounts-changed"));
  } catch {
    // Ignore storage restrictions
  }
}

export function formatNGN(value) {
  const num = Number(value ?? 0);
  return `\u20A6${num.toLocaleString("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatDateTime(isoString) {
  if (!isoString) return "—";
  return new Date(isoString).toLocaleString("en-NG", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function newIdempotencyKey(prefix = "bbk") {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return `${prefix}_${window.crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function isValidNigerianPhoneClient(raw) {
  const cleaned = String(raw || "").trim().replace(/[\s\-()]+/g, "");
  if (/^\+2340?(70|80|81|90|91)\d{8}$/.test(cleaned)) return true;
  if (/^2340?(70|80|81|90|91)\d{8}$/.test(cleaned)) return true;
  if (/^0(70|80|81|90|91)\d{8}$/.test(cleaned)) return true;
  if (/^(70|80|81|90|91)\d{8}$/.test(cleaned)) return true;
  return false;
}

export function validatePasswordClient(pw, confirmPw) {
  if (!pw || pw.length < 7) return "Password must be at least 7 characters long.";
  if (!/[^A-Za-z0-9\s]/.test(pw)) return "Password must contain at least one symbol (e.g. !@#$).";
  if (confirmPw !== undefined && pw !== confirmPw) return "Passwords do not match.";
  return null;
}
