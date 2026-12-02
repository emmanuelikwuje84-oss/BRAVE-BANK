/** Application bootstrap: unified <=2s splash screen, instant SPA navigation with cache + History API, App Lock, and session lifecycle. */

import { apiRequest, ensureCsrfToken } from "./api.js";
import { initAuthFlow, openSwitchAccountModal } from "./auth.js";
import { renderPayments } from "./bills.js";
import { renderCards } from "./cards.js";
import { renderAccountDetails, renderDashboard } from "./dashboard.js";
import {
  initStarfieldBackdrop,
  isSoundMuted,
  toggleSoundMuted,
  unlockAudioOnGesture,
} from "./effects.js";
import { renderHistory } from "./history.js";
import { icon } from "./icons.js";
import { hydrateBrandElements } from "./logo.js";
import { renderNotifications } from "./notifications.js";
import { renderProfile, renderSettings, renderSupport } from "./profile.js";
import { renderSavings } from "./savings.js";
import {
  appState,
  clearAuthState,
  escapeHtml,
  maskPhoneDisplay,
  rememberAccount,
} from "./state.js";
import { renderAddMoney, renderTransfers, renderWithdraw } from "./transfers.js";
import { closeModal, showToast, withButtonLoading } from "./ui.js";

const splashScreen = document.getElementById("splash-screen");
const authShell = document.getElementById("auth-shell");
const appShell = document.getElementById("app-shell");
const topUtilityBar = document.getElementById("top-utility-bar");
const sidebar = document.getElementById("sidebar");
const viewRoot = document.getElementById("view-root");
const pageTitle = document.getElementById("page-title");
const pageSubtitle = document.getElementById("page-subtitle");
const notifBadge = document.getElementById("nav-notif-badge");
const topNotifDot = document.getElementById("top-notif-dot");
const topProfileBtn = document.getElementById("top-profile-btn");
const sidebarUserCard = document.getElementById("sidebar-user-card");
const appLockOverlay = document.getElementById("app-lock-overlay");

const SPLASH_MIN_MS = 1050;
const SPLASH_MAX_MS = 1650; // Total splash + 280ms fade stays strictly <= 2.0s

let splashDone = false;
let activeNavController = null;
let activeNavToken = 0;
let historyDepth = 0;
let activePaymentsSubArg = "airtime";

const VALID_VIEWS = new Set([
  "dashboard",
  "add-money",
  "withdraw",
  "transfers",
  "payments",
  "savings",
  "cards",
  "history",
  "account-details",
  "notifications",
  "profile",
  "settings",
  "support",
]);

const VIEW_META = {
  dashboard: ["BraveBank", "Banking Without Limits"],
  "add-money": ["Add Money", "Fund your BraveBank NGN account"],
  withdraw: ["Withdraw", "Simulated NGN cash-out"],
  transfers: ["Transfer", "Send money fast & safely"],
  payments: ["Pay Bills", "Airtime, data, electricity, TV & education"],
  savings: ["Savings Vault", "Automated NGN goals & simulated interest"],
  cards: ["Cards Management", "Simulated Verve & Mastercard virtual cards"],
  history: ["Transaction History", "Ledger records & downloadable receipts"],
  "account-details": ["Account Details", "BraveBank 10-digit NGN account"],
  notifications: ["Notifications Center", "Account & transaction alerts"],
  profile: ["Profile & KYC", "Customer identity and verification status"],
  settings: ["Security & Settings", "4-digit PIN, password, access & sessions"],
  support: ["24/7 Support", "FAQs and support tickets"],
};

// Render declarative BraveBank swoosh stars, wordmarks, watermarks, and ambient starfield
hydrateBrandElements();
initStarfieldBackdrop();
unlockAudioOnGesture();

const topSoundToggleBtn = document.getElementById("top-sound-toggle-btn");
function syncAllSoundButtons() {
  const muted = isSoundMuted();
  if (topSoundToggleBtn) {
    topSoundToggleBtn.innerHTML = muted ? icon("volumeX", 17) : icon("volume2", 17);
    topSoundToggleBtn.setAttribute(
      "aria-label",
      muted ? "Unmute transaction sounds" : "Mute transaction sounds"
    );
    topSoundToggleBtn.setAttribute(
      "title",
      muted ? "Sounds Muted (Click to Enable)" : "Sounds On (Click to Mute)"
    );
    topSoundToggleBtn.classList.toggle("is-muted", muted);
  }
  const dashSoundBtn = document.getElementById("dash-sound-btn");
  if (dashSoundBtn) {
    dashSoundBtn.innerHTML = muted ? icon("volumeX", 18) : icon("volume2", 18);
    dashSoundBtn.classList.toggle("is-muted", muted);
    dashSoundBtn.setAttribute(
      "aria-label",
      muted ? "Unmute transaction sounds" : "Mute transaction sounds"
    );
    dashSoundBtn.setAttribute("title", muted ? "Sounds Muted" : "Sounds On");
  }
  const settingsSoundBtn = document.getElementById("settings-sound-toggle-btn");
  if (settingsSoundBtn) {
    settingsSoundBtn.innerHTML = `${muted ? icon("volumeX", 16) : icon("volume2", 16)} <span>${muted ? "Sounds Muted" : "Sounds Enabled"}</span>`;
  }
}
syncAllSoundButtons();
if (topSoundToggleBtn) {
  topSoundToggleBtn.addEventListener("click", () => {
    const muted = toggleSoundMuted();
    showToast(muted ? "Transaction sounds muted." : "Transaction sounds enabled.", "info");
  });
}
window.addEventListener("bravebank:sound-pref-changed", syncAllSoundButtons);

function dismissSplash() {
  if (splashDone) return;
  splashDone = true;
  if (splashScreen) {
    splashScreen.classList.add("fade-out");
    window.setTimeout(() => {
      splashScreen.classList.add("hidden");
    }, 290);
  }
}

function updateUserChrome() {
  if (!appState.user) return;
  const initials = `${appState.user.first_name[0] || "B"}${appState.user.surname[0] || "B"}`.toUpperCase();
  topProfileBtn.textContent = initials;
  sidebarUserCard.innerHTML = `
    <strong>${escapeHtml(appState.user.first_name)} ${escapeHtml(appState.user.surname)}</strong>
    <span>${escapeHtml(appState.user.phone_number)}</span><br/>
    <span>Acct: ${escapeHtml(appState.user.account_number || "—")}</span>
  `;
}

function updateNotifBadge(count) {
  if (count > 0) {
    notifBadge.textContent = String(count);
    notifBadge.classList.remove("hidden");
    topNotifDot.textContent = count > 99 ? "99+" : String(count);
    topNotifDot.classList.remove("hidden");
  } else {
    notifBadge.classList.add("hidden");
    topNotifDot.classList.add("hidden");
  }
}

function parseRawView(rawView) {
  const [name, sub] = String(rawView || "dashboard").split(":");
  const viewName = VALID_VIEWS.has(name) ? name : "dashboard";
  return { viewName, subArg: sub || "" };
}

function getHashView() {
  const raw = (window.location.hash || "").replace(/^#/, "").trim();
  if (!raw) return null;
  const [name] = raw.split(":");
  return VALID_VIEWS.has(name) ? raw : null;
}

function goBack(fallback = "dashboard") {
  if (historyDepth > 0) {
    window.history.back();
    return;
  }
  navigate(fallback, { replaceHistory: true });
}

async function navigate(rawView, options = {}) {
  const {
    pushHistory = true,
    replaceHistory = false,
    forceRefresh = false,
    fromPopstate = false,
  } = options;

  if (!appState.user) return;

  const { viewName, subArg } = parseRawView(rawView);
  const normalizedRaw = subArg ? `${viewName}:${subArg}` : viewName;

  // Avoid duplicate re-renders when user clicks the currently displayed view
  const isSamePayments =
    viewName !== "payments" || activePaymentsSubArg === (subArg || "airtime");
  if (
    !forceRefresh &&
    !fromPopstate &&
    appState.activeView === viewName &&
    isSamePayments &&
    viewRoot.children.length > 0
  ) {
    sidebar.classList.remove("open");
    return;
  }

  // Cancel any in-flight fetch from a superseded navigation
  if (activeNavController) {
    activeNavController.abort();
  }
  activeNavController = new AbortController();
  const navToken = ++activeNavToken;
  const signal = activeNavController.signal;

  if (viewName === "payments") {
    activePaymentsSubArg = subArg || "airtime";
  }

  appState.activeView = viewName;
  sidebar.classList.remove("open");

  if (topUtilityBar) {
    topUtilityBar.classList.toggle("mobile-dash-hidden", viewName === "dashboard");
  }

  document.querySelectorAll(".nav-item, .bottom-nav-btn").forEach((item) => {
    item.classList.toggle("active", item.dataset.view === viewName);
  });

  const [title, sub] = VIEW_META[viewName] || ["BraveBank", ""];
  pageTitle.textContent = title;
  pageSubtitle.textContent = sub;

  // Sync browser History API cleanly without page reloads
  if (replaceHistory) {
    window.history.replaceState(
      { bbAuth: true, view: normalizedRaw },
      "",
      `#${normalizedRaw}`
    );
  } else if (pushHistory && !fromPopstate) {
    const currentHash = window.location.hash.replace(/^#/, "");
    if (currentHash !== normalizedRaw) {
      window.history.pushState(
        { bbAuth: true, view: normalizedRaw },
        "",
        `#${normalizedRaw}`
      );
      historyDepth += 1;
    }
  }

  // Delay lightweight loading indicator so cached or fast responses render with ZERO loading flash
  let rendered = false;
  const slowPlaceholderTimer = window.setTimeout(() => {
    if (!rendered && navToken === activeNavToken && !signal.aborted && viewRoot.children.length === 0) {
      viewRoot.innerHTML = `<div class="card empty-state">Loading ${escapeHtml(title)}...</div>`;
    }
  }, 140);

  const ctx = {
    signal,
    forceRefresh,
    isActive: () => navToken === activeNavToken && !signal.aborted && Boolean(appState.user),
    navigate,
    goBack,
    refreshChrome: updateNotifBadge,
    refreshUser: updateUserChrome,
    onLogout: performLogout,
    onLockApp: lockApp,
    onSwitchAccount: handleSwitchAccountFromApp,
    showLoadingFallback: () => {
      if (!rendered && navToken === activeNavToken && !signal.aborted) {
        viewRoot.innerHTML = `<div class="card empty-state">Loading ${escapeHtml(title)}...</div>`;
      }
    },
  };

  try {
    if (viewName === "dashboard") {
      await renderDashboard(viewRoot, navigate, updateNotifBadge, ctx);
    } else if (viewName === "add-money") {
      await renderAddMoney(viewRoot, navigate, ctx);
    } else if (viewName === "withdraw") {
      await renderWithdraw(viewRoot, navigate, ctx);
    } else if (viewName === "transfers") {
      await renderTransfers(viewRoot, navigate, ctx);
    } else if (viewName === "payments") {
      await renderPayments(viewRoot, navigate, subArg || "airtime", ctx);
    } else if (viewName === "savings") {
      await renderSavings(viewRoot, navigate, ctx);
    } else if (viewName === "cards") {
      await renderCards(viewRoot, navigate, ctx);
    } else if (viewName === "history") {
      await renderHistory(viewRoot, navigate, ctx);
    } else if (viewName === "account-details") {
      await renderAccountDetails(viewRoot, navigate, ctx);
    } else if (viewName === "notifications") {
      await renderNotifications(viewRoot, navigate, updateNotifBadge, ctx);
    } else if (viewName === "profile") {
      await renderProfile(viewRoot, navigate, updateUserChrome, performLogout, ctx);
    } else if (viewName === "settings") {
      await renderSettings(viewRoot, navigate, updateUserChrome, ctx);
    } else if (viewName === "support") {
      await renderSupport(viewRoot, navigate, ctx);
    }
    rendered = true;
  } catch (err) {
    rendered = true;
    if ((err && err.isAborted) || signal.aborted || navToken !== activeNavToken) {
      return;
    }
    viewRoot.innerHTML = `<div class="card empty-state" style="color:var(--danger);">${escapeHtml(err.message)}</div>`;
    showToast(err.message, "error");
  } finally {
    window.clearTimeout(slowPlaceholderTimer);
  }
}

function hideLockOverlay() {
  appState.isLocked = false;
  if (appLockOverlay) {
    appLockOverlay.classList.add("hidden");
  }
  const pwEl = document.getElementById("app-lock-password");
  const errEl = document.getElementById("app-lock-error");
  if (pwEl) pwEl.value = "";
  if (errEl) {
    errEl.textContent = "";
    errEl.classList.add("hidden");
  }
}

function lockApp() {
  if (!appState.user || !appLockOverlay) return;
  appState.isLocked = true;
  sidebar.classList.remove("open");
  closeModal();

  const u = appState.user;
  const initials = `${u.first_name?.[0] || "B"}${u.surname?.[0] || "B"}`.toUpperCase();
  document.getElementById("lock-user-initials").textContent = initials;
  document.getElementById("lock-user-name").textContent = `${u.first_name} ${u.surname}`.trim();
  document.getElementById("lock-user-sub").textContent = `${maskPhoneDisplay(u.phone_number)}${u.account_number ? ` • Acct ${u.account_number}` : ""}`;

  const errEl = document.getElementById("app-lock-error");
  if (errEl) {
    errEl.textContent = "";
    errEl.classList.add("hidden");
  }
  const pwEl = document.getElementById("app-lock-password");
  if (pwEl) pwEl.value = "";

  appLockOverlay.classList.remove("hidden");
  window.setTimeout(() => pwEl && pwEl.focus(), 60);
}

async function enterAuthenticatedShell(initialView = null) {
  if (!appState.user) {
    appState.user = await apiRequest("/api/auth/me");
  }
  rememberAccount(appState.user);
  if (!appState.accessToken && !appState.csrfToken) {
    await ensureCsrfToken();
  }
  hideLockOverlay();
  updateUserChrome();
  authShell.classList.add("hidden");
  appShell.classList.remove("hidden");

  const startView = initialView || getHashView() || "dashboard";
  historyDepth = 0;
  await navigate(startView, { replaceHistory: true, pushHistory: false });
}

const authController = initAuthFlow({ enterAuthenticatedShell });

function exitToAuthShell(screen = "login", selectedAccount = null) {
  if (activeNavController) {
    activeNavController.abort();
    activeNavController = null;
  }
  activeNavToken += 1;
  historyDepth = 0;

  hideLockOverlay();
  closeModal();
  clearAuthState();
  viewRoot.innerHTML = "";
  updateNotifBadge(0);

  appShell.classList.add("hidden");
  authShell.classList.remove("hidden");
  if (selectedAccount !== undefined && selectedAccount !== null) {
    authController.selectAccountForLogin(selectedAccount);
  } else if (selectedAccount === null) {
    authController.selectAccountForLogin(null);
  }
  authController.showAuthScreen(screen, true, { pushHistory: false });
  if (window.location.hash && window.location.hash !== `#${screen}`) {
    window.history.replaceState({ bbAuth: false, screen }, "", `#${screen}`);
  }
}

async function performLogout(options = {}) {
  const { silent = false, selectedAccount = undefined } = options;
  try {
    await apiRequest(
      "/api/auth/logout",
      { method: "POST", suppressSessionExpired: true },
      false
    );
  } catch {
    // Ensure local auth state resets cleanly regardless of server response
  }
  appState.pendingRegistration = null;
  const loginPwEl = document.getElementById("login-password");
  if (loginPwEl) loginPwEl.value = "";
  exitToAuthShell("login", selectedAccount);
  if (!silent) {
    showToast("Signed out securely. Password is required to sign back in.", "info");
  }
}

function handleSwitchAccountFromApp() {
  openSwitchAccountModal({
    currentUser: appState.user,
    onSelectAccount: async (account) => {
      await performLogout({ silent: true, selectedAccount: account });
      if (account) {
        showToast(
          `Switched to ${account.firstName || "account"}. Enter password to continue.`,
          "info"
        );
      } else {
        showToast("Signed out. Enter phone number and password to sign in.", "info");
      }
    },
  });
}

// App Lock form handlers
const appLockForm = document.getElementById("app-lock-form");
if (appLockForm) {
  appLockForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const pwEl = document.getElementById("app-lock-password");
    const errEl = document.getElementById("app-lock-error");
    const password = pwEl.value;
    if (!password) {
      errEl.textContent = "Enter your password to unlock.";
      errEl.classList.remove("hidden");
      return;
    }
    errEl.classList.add("hidden");
    const btn = document.getElementById("app-lock-unlock-btn");
    await withButtonLoading(btn, "Unlocking...", async () => {
      try {
        await apiRequest("/api/auth/verify-password", {
          method: "POST",
          body: JSON.stringify({ password }),
        });
        hideLockOverlay();
        showToast("BraveBank unlocked.", "success");
      } catch (err) {
        errEl.textContent = err.message || "Incorrect password.";
        errEl.classList.remove("hidden");
      }
    });
  });
}

const appLockLogoutBtn = document.getElementById("app-lock-logout-btn");
if (appLockLogoutBtn) {
  appLockLogoutBtn.addEventListener("click", () => performLogout());
}

// App navigation & logout listeners (bound once)
document.querySelectorAll("[data-view]").forEach((btn) => {
  btn.addEventListener("click", () => navigate(btn.dataset.view));
});
document.getElementById("top-notif-btn").addEventListener("click", () => navigate("notifications"));
document.getElementById("top-profile-btn").addEventListener("click", () => navigate("profile"));
document.getElementById("open-sidebar-btn").addEventListener("click", () => sidebar.classList.add("open"));
document.getElementById("close-sidebar-btn").addEventListener("click", () => sidebar.classList.remove("open"));
document.getElementById("logout-btn").addEventListener("click", () => performLogout());
document.getElementById("top-logout-btn").addEventListener("click", () => performLogout());

// Browser Back / Forward navigation (never triggers splash or page reload)
window.addEventListener("popstate", (event) => {
  if (!splashDone) return;

  if (appState.user) {
    if (historyDepth > 0) historyDepth -= 1;
    const stateView = event.state && event.state.bbAuth && event.state.view;
    const hashView = getHashView();
    const targetView = stateView || hashView || "dashboard";
    navigate(targetView, { pushHistory: false, fromPopstate: true });
  } else {
    const stateScreen = event.state && !event.state.bbAuth && event.state.screen;
    const hashRaw = (window.location.hash || "").replace(/^#/, "");
    const targetScreen =
      stateScreen ||
      (["login", "register", "reset"].includes(hashRaw) ? hashRaw : "login");
    authController.showAuthScreen(targetScreen, true, { pushHistory: false });
  }
});

window.addEventListener("bravebank:session-expired", () => {
  exitToAuthShell("login");
  showToast("Your session expired. Please login again.", "error");
});

// Unified <=2s Splash Screen alongside fast session verification
const splashStartTs = performance.now();
let initialUser = null;

const authCheckPromise = apiRequest(
  "/api/auth/me",
  { suppressSessionExpired: true, timeoutMs: 1500 },
  true,
  false
)
  .then((user) => {
    initialUser = user;
  })
  .catch(() => {
    initialUser = null;
  });

function waitMs(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, Math.max(0, ms)));
}

async function runStartupFlow() {
  // Wait for auth check (capped at SPLASH_MAX_MS) and ensure minimum smooth reveal
  await Promise.race([authCheckPromise, waitMs(SPLASH_MAX_MS)]);
  const elapsed = performance.now() - splashStartTs;
  if (elapsed < SPLASH_MIN_MS) {
    await waitMs(Math.min(SPLASH_MIN_MS - elapsed, SPLASH_MAX_MS - elapsed));
  }

  dismissSplash();

  if (initialUser) {
    appState.user = initialUser;
    appState.keepSignedIn = Boolean(initialUser.keep_signed_in);
    await enterAuthenticatedShell();
  } else {
    exitToAuthShell("login");
  }
}

runStartupFlow();
