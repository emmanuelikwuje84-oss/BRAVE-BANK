/** Login, Account Access Preferences, Switch Account modal, Forgot Password, and password visibility controller. */

import { apiRequest } from "./api.js";
import { icon } from "./icons.js";
import {
  clearFormErrors,
  initRegistrationFlow,
  setBannerError,
  setFieldError,
} from "./registration.js";
import {
  appState,
  escapeHtml,
  formatPhoneLocal,
  getAccessPreference,
  getRememberedAccounts,
  isValidNigerianPhoneClient,
  maskPhoneDisplay,
  rememberAccount,
  removeRememberedAccount,
  validatePasswordClient,
} from "./state.js";
import { closeModal, openModal, showToast, withButtonLoading } from "./ui.js";

let isLoggingIn = false;
let isRequestingReset = false;
let isConfirmingReset = false;

export function openSwitchAccountModal({ currentUser = null, onSelectAccount }) {
  function drawModal() {
    const accounts = getRememberedAccounts();
    openModal(
      "Switch Account",
      `
        <div class="form-stack">
          <p class="muted-copy" style="font-size:0.84rem;">
            Choose a remembered account on this device or sign in with another BraveBank account. Only display identifiers are saved; passwords are never stored.
          </p>
          ${
            accounts.length
              ? `<div class="tx-list" id="switch-acct-list">
                  ${accounts
                    .map((acct) => {
                      const initials = `${acct.firstName?.[0] || "B"}${acct.surname?.[0] || "B"}`.toUpperCase();
                      const fullName = `${acct.firstName} ${acct.surname}`.trim() || "BraveBank Customer";
                      const isCurrent = currentUser && currentUser.phone_number === acct.phoneNumber;
                      return `
                        <div class="tx-row-item" style="cursor:default;">
                          <button type="button" class="tx-left" data-switch-pick="${escapeHtml(acct.phoneNumber)}" style="background:none; border:none; padding:0; text-align:left; cursor:pointer; flex:1;">
                            <span class="selected-acct-avatar">${escapeHtml(initials)}</span>
                            <div class="tx-meta">
                              <strong>${escapeHtml(fullName)} ${isCurrent ? '<span class="status-tag active" style="margin-left:4px;">Active</span>' : ""}</strong>
                              <small>${escapeHtml(maskPhoneDisplay(acct.phoneNumber))}${acct.accountNumber ? ` &bull; ${escapeHtml(acct.accountNumber)}` : ""}</small>
                            </div>
                          </button>
                          <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
                            <button type="button" class="btn btn-outline-blue btn-sm" data-switch-pick="${escapeHtml(acct.phoneNumber)}">
                              ${isCurrent ? "Re-auth" : "Select"}
                            </button>
                            <button type="button" class="btn btn-danger btn-sm" data-switch-remove="${escapeHtml(acct.phoneNumber)}" aria-label="Remove remembered account">
                              Remove
                            </button>
                          </div>
                        </div>`;
                    })
                    .join("")}
                </div>`
              : `<div class="empty-state" style="padding:18px 12px;">
                  <strong>No remembered accounts yet</strong>
                  <p class="muted-copy" style="margin-top:4px; font-size:0.82rem;">Accounts appear here after you sign in on this device.</p>
                </div>`
          }
          <button id="switch-other-acct-btn" type="button" class="btn btn-primary btn-pill btn-full">
            Use a Different Account
          </button>
        </div>
      `
    );

    document.querySelectorAll("[data-switch-pick]").forEach((el) => {
      el.addEventListener("click", async () => {
        const phone = el.dataset.switchPick;
        const picked = getRememberedAccounts().find((a) => a.phoneNumber === phone) || {
          phoneNumber: phone,
        };
        closeModal();
        if (onSelectAccount) await onSelectAccount(picked);
      });
    });

    document.querySelectorAll("[data-switch-remove]").forEach((el) => {
      el.addEventListener("click", () => {
        removeRememberedAccount(el.dataset.switchRemove);
        drawModal();
      });
    });

    const otherBtn = document.getElementById("switch-other-acct-btn");
    if (otherBtn) {
      otherBtn.addEventListener("click", async () => {
        closeModal();
        if (onSelectAccount) await onSelectAccount(null);
      });
    }
  }

  drawModal();
}

export function initAuthFlow({ enterAuthenticatedShell }) {
  const welcomeView = document.getElementById("welcome-view");
  const loginView = document.getElementById("login-view");
  const registerView = document.getElementById("register-view");
  const resetView = document.getElementById("reset-view");

  const loginForm = document.getElementById("login-form");
  const loginFormError = document.getElementById("login-form-error");
  const loginPhoneEl = document.getElementById("login-phone");
  const loginPwEl = document.getElementById("login-password");
  const selectedChip = document.getElementById("login-selected-account-chip");
  const selectedInitials = document.getElementById("selected-acct-initials");
  const selectedName = document.getElementById("selected-acct-name");
  const selectedSub = document.getElementById("selected-acct-sub");
  const rememberedCountEl = document.getElementById("remembered-acct-count");

  let regController = null;

  function syncRememberedCountBadge() {
    if (!rememberedCountEl) return;
    const count = getRememberedAccounts().length;
    rememberedCountEl.textContent = String(count);
    rememberedCountEl.classList.toggle("hidden", count === 0);
  }

  syncRememberedCountBadge();
  window.addEventListener("bravebank:remembered-accounts-changed", syncRememberedCountBadge);

  function selectAccountForLogin(account) {
    setBannerError(loginFormError, "");
    clearFormErrors(
      [
        ["login-phone", "err-login-phone"],
        ["login-password", "err-login-password"],
      ],
      loginFormError
    );
    if (loginPwEl) loginPwEl.value = "";

    if (account && account.phoneNumber) {
      const localPhone = formatPhoneLocal(account.phoneNumber);
      if (loginPhoneEl) loginPhoneEl.value = localPhone;
      if (selectedChip) {
        const initials = `${account.firstName?.[0] || "B"}${account.surname?.[0] || "B"}`.toUpperCase();
        selectedInitials.textContent = initials;
        selectedName.textContent =
          `${account.firstName || ""} ${account.surname || ""}`.trim() || "Selected Account";
        selectedSub.textContent = `${maskPhoneDisplay(account.phoneNumber)}${account.accountNumber ? ` • ${account.accountNumber}` : ""}`;
        selectedChip.classList.remove("hidden");
      }
      window.setTimeout(() => loginPwEl && loginPwEl.focus(), 50);
    } else {
      if (loginPhoneEl) loginPhoneEl.value = "";
      if (selectedChip) selectedChip.classList.add("hidden");
      window.setTimeout(() => loginPhoneEl && loginPhoneEl.focus(), 50);
    }
  }

  function showAuthScreen(screen, syncRegStep = true, { pushHistory = true } = {}) {
    const resolved = ["welcome", "login", "register", "reset"].includes(screen)
      ? screen
      : "login";

    if (welcomeView) welcomeView.classList.toggle("hidden", resolved !== "welcome");
    if (loginView) loginView.classList.toggle("hidden", resolved !== "login");
    if (registerView) registerView.classList.toggle("hidden", resolved !== "register");
    if (resetView) resetView.classList.toggle("hidden", resolved !== "reset");

    if (resolved === "login") {
      syncRememberedCountBadge();
    }
    if (resolved === "register" && syncRegStep && regController) {
      regController.showCurrentStep();
    }
    if (pushHistory && window.location.hash !== `#${resolved}`) {
      window.history.pushState({ bbAuth: false, screen: resolved }, "", `#${resolved}`);
    }
  }

  regController = initRegistrationFlow({ showAuthScreen, enterAuthenticatedShell });

  // Crisp SVG eye toggles for password inputs
  document.querySelectorAll("[data-toggle-pw]").forEach((btn) => {
    btn.innerHTML = icon("eye", 18);
    btn.addEventListener("click", () => {
      const input = document.getElementById(btn.dataset.togglePw);
      if (!input) return;
      const isPassword = input.type === "password";
      input.type = isPassword ? "text" : "password";
      btn.innerHTML = isPassword ? icon("eyeOff", 18) : icon("eye", 18);
    });
  });

  [
    ["login-phone", "err-login-phone"],
    ["login-password", "err-login-password"],
  ].forEach(([inputId, errId]) => {
    const el = document.getElementById(inputId);
    if (el) {
      el.addEventListener("input", () => {
        setFieldError(inputId, errId, "");
        setBannerError(loginFormError, "");
        if (inputId === "login-phone" && selectedChip && !selectedChip.classList.contains("hidden")) {
          selectedChip.classList.add("hidden");
        }
      });
    }
  });

  const clearSelectedBtn = document.getElementById("clear-selected-acct-btn");
  if (clearSelectedBtn) {
    clearSelectedBtn.addEventListener("click", () => selectAccountForLogin(null));
  }

  // Optional Welcome buttons (if ever visited)
  const welcomeLoginBtn = document.getElementById("welcome-login-btn");
  if (welcomeLoginBtn) {
    welcomeLoginBtn.addEventListener("click", () => {
      showAuthScreen("login");
      loginPhoneEl && loginPhoneEl.focus();
    });
  }
  const welcomeCreateBtn = document.getElementById("welcome-create-btn");
  if (welcomeCreateBtn) {
    welcomeCreateBtn.addEventListener("click", () => {
      appState.pendingRegistration = null;
      showAuthScreen("register");
      document.getElementById("reg-first-name").focus();
    });
  }

  // Auth navigation
  document.getElementById("switch-to-register-btn").addEventListener("click", () => {
    appState.pendingRegistration = null;
    showAuthScreen("register");
    document.getElementById("reg-first-name").focus();
  });
  document.getElementById("open-reset-btn").addEventListener("click", () => showAuthScreen("reset"));
  document.getElementById("back-to-login-btn").addEventListener("click", () => showAuthScreen("login"));

  const switchAccountBtn = document.getElementById("open-switch-account-btn");
  if (switchAccountBtn) {
    switchAccountBtn.addEventListener("click", () => {
      openSwitchAccountModal({
        currentUser: null,
        onSelectAccount: (picked) => {
          selectAccountForLogin(picked);
        },
      });
    });
  }

  // Login submission (uses preference activated in Settings)
  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (isLoggingIn) return;

    clearFormErrors(
      [
        ["login-phone", "err-login-phone"],
        ["login-password", "err-login-password"],
      ],
      loginFormError
    );

    const phone = loginPhoneEl.value.trim();
    const password = loginPwEl.value;
    let valid = true;

    if (!isValidNigerianPhoneClient(phone)) {
      setFieldError(
        "login-phone",
        "err-login-phone",
        "Enter a valid Nigerian phone number (e.g. 08012345678 or +2348012345678)."
      );
      valid = false;
    }
    if (!password) {
      setFieldError("login-password", "err-login-password", "Password is required.");
      valid = false;
    }
    if (!valid) return;

    const keepSignedIn = getAccessPreference() === "keep_signed_in";

    isLoggingIn = true;
    const btn = document.getElementById("login-submit-btn");
    try {
      await withButtonLoading(btn, "Signing in...", async () => {
        try {
          const data = await apiRequest("/api/auth/login", {
            method: "POST",
            body: JSON.stringify({
              phone_number: phone,
              password,
              keep_signed_in: keepSignedIn,
            }),
          });
          appState.accessToken = data.access_token || null;
          appState.csrfToken = data.csrf_token || null;
          appState.user = data.user;
          appState.keepSignedIn = Boolean(data.keep_signed_in);
          appState.pendingRegistration = null;
          rememberAccount(data.user);
          if (loginPwEl) loginPwEl.value = "";
          if (selectedChip) selectedChip.classList.add("hidden");
          await enterAuthenticatedShell("dashboard");
        } catch (err) {
          setBannerError(loginFormError, err.message);
          showToast(err.message, "error");

          // If incomplete registration, authenticate via /register/resume cleanly
          if (err.status === 403) {
            try {
              const resumeRes = await apiRequest("/api/auth/register/resume", {
                method: "POST",
                body: JSON.stringify({ phone_number: phone, password }),
              });
              if (resumeRes.step === "verify_email" || resumeRes.step === "set_pin") {
                regController.resumeFromLogin(resumeRes);
              }
            } catch {
              // Keep login error banner visible if resume fails
            }
          }
        }
      });
    } finally {
      isLoggingIn = false;
    }
  });

  // Password Reset
  const resetReqForm = document.getElementById("reset-request-form");
  const resetConfirmForm = document.getElementById("reset-confirm-form");

  resetReqForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (isRequestingReset) return;
    const phone = document.getElementById("reset-phone").value.trim();
    if (!isValidNigerianPhoneClient(phone)) {
      showToast("Enter a valid Nigerian phone number (e.g. 08012345678).", "error");
      return;
    }

    isRequestingReset = true;
    const btn = resetReqForm.querySelector("button[type='submit']");
    try {
      await withButtonLoading(btn, "Sending Code...", async () => {
        try {
          const res = await apiRequest("/api/auth/password/reset-request", {
            method: "POST",
            body: JSON.stringify({ phone_number: phone }),
          });
          showToast(res.message, "success");
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    } finally {
      isRequestingReset = false;
    }
  });

  resetConfirmForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (isConfirmingReset) return;
    const phone = document.getElementById("reset-phone").value.trim();
    const otpCode = document.getElementById("reset-otp").value.trim();
    const pw = document.getElementById("reset-new-pw").value;
    const confirmPw = document.getElementById("reset-confirm-pw").value;

    if (!isValidNigerianPhoneClient(phone)) {
      showToast("Enter a valid Nigerian phone number (e.g. 08012345678).", "error");
      return;
    }
    if (!/^\d{6}$/.test(otpCode)) {
      showToast("Enter the 6-digit verification code from your email.", "error");
      return;
    }
    const pwErr = validatePasswordClient(pw, confirmPw);
    if (pwErr) {
      showToast(pwErr, "error");
      return;
    }

    isConfirmingReset = true;
    const btn = resetConfirmForm.querySelector("button[type='submit']");
    try {
      await withButtonLoading(btn, "Resetting Password...", async () => {
        try {
          const res = await apiRequest("/api/auth/password/reset-confirm", {
            method: "POST",
            body: JSON.stringify({
              phone_number: phone,
              otp_code: otpCode,
              new_password: pw,
              confirm_password: confirmPw,
            }),
          });
          resetReqForm.reset();
          resetConfirmForm.reset();
          showToast(res.message, "success");
          showAuthScreen("login");
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    } finally {
      isConfirmingReset = false;
    }
  });

  return { showAuthScreen, selectAccountForLogin };
}
