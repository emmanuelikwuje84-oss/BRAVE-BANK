/** Customer Profile, Account Access Controls, Security & PIN Settings, Active Sessions, and 24/7 Support screens. */

import { apiRequest } from "./api.js";
import { isSoundMuted, toggleSoundMuted } from "./effects.js";
import { icon } from "./icons.js";
import {
  appState,
  escapeHtml,
  formatDateTime,
  getAccessPreference,
  getCachedEntry,
  invalidateCache,
  rememberAccount,
  setAccessPreference,
  setCachedEntry,
} from "./state.js";
import { showToast, withButtonLoading } from "./ui.js";

function drawProfileDom(root, navigate, refreshUser, onLogout, me, ctx) {
  appState.user = me;
  refreshUser();

  const initials = `${me.first_name[0] || "B"}${me.surname[0] || "B"}`.toUpperCase();
  const statusBadge = me.email_verified
    ? "Email Verified"
    : me.phone_verified
      ? "Phone Verified"
      : "Verification Pending";

  root.innerHTML = `
    <div class="grid-2">
      <section class="card form-stack">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <button type="button" class="back-arrow-btn" id="prof-back-btn" aria-label="Back to Home">${icon("arrowLeft", 20)}</button>
          <span class="status-tag verified">${escapeHtml(statusBadge)}</span>
        </div>

        <div style="text-align:center;">
          <div class="avatar-chip" style="width:70px; height:70px; font-size:1.4rem; margin:0 auto 10px;">
            ${escapeHtml(initials)}
          </div>
          <h3 style="margin:0; font-size:1.25rem;">${escapeHtml(me.first_name)} ${escapeHtml(me.surname)}</h3>
          <small style="color:var(--muted);">BraveBank NGN Customer</small>
        </div>

        <div class="summary-blue-card">
          <div class="summary-kv-row">
            <span class="summary-kv-left">Phone Number</span>
            <strong class="summary-kv-val">${escapeHtml(me.phone_number)} (${me.phone_verified ? "Verified" : "Unverified"})</strong>
          </div>
          <div class="summary-kv-row">
            <span class="summary-kv-left">Account Number</span>
            <strong class="summary-kv-val">${escapeHtml(me.account_number || "—")}</strong>
          </div>
          <div class="summary-kv-row">
            <span class="summary-kv-left">Email Address</span>
            <strong class="summary-kv-val">${me.email ? `${escapeHtml(me.email)} (${me.email_verified ? "Verified" : "Pending"})` : "Not linked"}</strong>
          </div>
          <div class="summary-kv-row">
            <span class="summary-kv-left">Member Since</span>
            <strong class="summary-kv-val">${escapeHtml(formatDateTime(me.created_at))}</strong>
          </div>
        </div>

        <div class="grid-2 compact-grid">
          <button id="prof-acct-btn" type="button" class="btn btn-outline-blue btn-pill">Account Details</button>
          <button id="prof-sec-btn" type="button" class="btn btn-primary btn-pill">Security &amp; Access</button>
        </div>

        <div class="grid-2 compact-grid">
          <button id="prof-lock-btn" type="button" class="btn btn-outline-blue btn-pill">
            ${icon("lock", 16)}
            <span>Lock App</span>
          </button>
          <button id="prof-switch-btn" type="button" class="btn btn-outline-blue btn-pill">
            ${icon("userPlus", 16)}
            <span>Switch Account</span>
          </button>
        </div>

        <button id="prof-support-btn" type="button" class="option-row">
          <span style="display:flex; align-items:center; gap:10px;">${icon("helpCircle", 18)} <strong>24/7 Support &amp; FAQs</strong></span>
          ${icon("chevronRight", 18)}
        </button>

        <button id="prof-logout-btn" type="button" class="btn btn-danger btn-pill btn-full">
          ${icon("logOut", 17)}
          <span>Sign Out Completely</span>
        </button>
      </section>

      <section class="card form-stack">
        <h3>Update &amp; Verify Email</h3>
        <p class="muted-copy">Manage the verified email address associated with your BraveBank account.</p>
        <form id="link-email-form" class="form-stack">
          <label class="field">
            <span>Email Address</span>
            <div style="display:flex; gap:8px;">
              <input id="link-email-input" type="email" required value="${escapeHtml(me.email || "")}" placeholder="you@example.com" />
              <button type="submit" class="btn btn-outline-blue">Update</button>
            </div>
          </label>
        </form>
        <form id="verify-email-form" class="form-stack ${me.email && !me.email_verified ? "" : "hidden"}">
          <label class="field">
            <span>6-Digit Email Verification Code</span>
            <div style="display:flex; gap:8px;">
              <input id="verify-email-code" type="text" maxlength="6" pattern="\\d{6}" required placeholder="123456" />
              <button type="submit" class="btn btn-primary">Verify</button>
            </div>
          </label>
        </form>
      </section>
    </div>
  `;

  document.getElementById("prof-back-btn").addEventListener("click", () => {
    if (ctx.goBack) ctx.goBack("dashboard");
    else navigate("dashboard");
  });
  document.getElementById("prof-acct-btn").addEventListener("click", () => navigate("account-details"));
  document.getElementById("prof-sec-btn").addEventListener("click", () => navigate("settings"));
  document.getElementById("prof-support-btn").addEventListener("click", () => navigate("support"));
  document.getElementById("prof-lock-btn").addEventListener("click", () => ctx.onLockApp?.());
  document.getElementById("prof-switch-btn").addEventListener("click", () => ctx.onSwitchAccount?.());
  document.getElementById("prof-logout-btn").addEventListener("click", onLogout);

  document.getElementById("link-email-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const emailInput = document.getElementById("link-email-input").value.trim();
    const btn = e.target.querySelector("button[type='submit']");
    await withButtonLoading(btn, "Sending...", async () => {
      try {
        const res = await apiRequest("/api/auth/email/link", {
          method: "POST",
          body: JSON.stringify({ email: emailInput }),
        });
        invalidateCache("profileMe");
        showToast(res.message, "success");
        document.getElementById("verify-email-form").classList.remove("hidden");
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  });

  document.getElementById("verify-email-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = document.getElementById("verify-email-code").value.trim();
    const btn = e.target.querySelector("button[type='submit']");
    await withButtonLoading(btn, "Verifying...", async () => {
      try {
        await apiRequest("/api/auth/email/verify", {
          method: "POST",
          body: JSON.stringify({ otp_code: code }),
        });
        invalidateCache("profileMe");
        showToast("Email verified!", "success");
        await renderProfile(root, navigate, refreshUser, onLogout, { ...ctx, forceRefresh: true });
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  });
}

export async function renderProfile(root, navigate, refreshUser, onLogout, ctx = {}) {
  const cachedMe = getCachedEntry("profileMe", 30000);
  if (appState.user && !ctx.forceRefresh) {
    drawProfileDom(root, navigate, refreshUser, onLogout, appState.user, ctx);
    if (!cachedMe || !cachedMe.isFresh) {
      apiRequest("/api/auth/me", { signal: ctx.signal })
        .then((fresh) => {
          setCachedEntry("profileMe", fresh);
          rememberAccount(fresh);
          if (ctx.isActive && ctx.isActive() && JSON.stringify(fresh) !== JSON.stringify(appState.user)) {
            drawProfileDom(root, navigate, refreshUser, onLogout, fresh, ctx);
          } else {
            appState.user = fresh;
            refreshUser();
          }
        })
        .catch(() => {});
    }
    return;
  }

  const me = await apiRequest("/api/auth/me", { signal: ctx.signal });
  if (ctx.isActive && !ctx.isActive()) return;
  setCachedEntry("profileMe", me);
  rememberAccount(me);
  drawProfileDom(root, navigate, refreshUser, onLogout, me, ctx);
}

function drawSettingsDom(root, navigate, refreshUser, me, sessions, ctx) {
  appState.user = me;
  refreshUser();
  const isKeepActive =
    typeof me.keep_signed_in === "boolean"
      ? me.keep_signed_in
      : getAccessPreference() === "keep_signed_in";
  const currentPref = isKeepActive ? "keep_signed_in" : "require_password";

  root.innerHTML = `
    <div class="grid-2">
      <section class="card form-stack">
        <div style="display:flex; align-items:center; gap:10px;">
          <button type="button" class="back-arrow-btn" id="sec-back-btn" aria-label="Back to Profile">${icon("arrowLeft", 20)}</button>
          <h3 style="margin:0;">4-Digit Transaction PIN</h3>
        </div>
        <p class="muted-copy" style="font-size:0.82rem;">
          All transfers, withdrawals, savings, and bill payments use a 4-digit PIN. Upgrading from an older 6-digit PIN? Enter your current 6-digit PIN or reset via OTP below.
        </p>
        <form id="pin-form" class="form-stack">
          ${
            me.has_transaction_pin
              ? `
            <label class="field">
              <span>Current PIN (4 digits, or 6 digits if upgrading)</span>
              <input id="pin-current" type="password" inputmode="numeric" minlength="4" maxlength="6" pattern="(\\d{4}|\\d{6})" required placeholder="Current PIN" />
            </label>`
              : ""
          }
          <label class="field">
            <span>${me.has_transaction_pin ? "New 4-Digit PIN" : "Set 4-Digit PIN"}</span>
            <input id="pin-new" type="password" inputmode="numeric" maxlength="4" pattern="\\d{4}" required placeholder="4 digits" />
          </label>
          <label class="field">
            <span>Confirm 4-Digit PIN</span>
            <input id="pin-confirm" type="password" inputmode="numeric" maxlength="4" pattern="\\d{4}" required placeholder="Repeat 4 digits" />
          </label>
          <button type="submit" class="btn btn-primary btn-pill">${me.has_transaction_pin ? "Update to 4-Digit PIN" : "Set 4-Digit PIN"}</button>
        </form>

        <div style="border-top:1px solid var(--border); padding-top:12px;">
          <p class="muted-copy" style="font-size:0.8rem; margin:0 0 8px;">
            ${
              me.email && me.email_verified
                ? `Recover or upgrade your PIN with a 6-digit code sent to your verified email (<strong>${escapeHtml(me.email)}</strong>).`
                : "Verify your email address in Profile before requesting a transaction PIN reset."
            }
          </p>
          <button
            id="request-pin-reset-btn"
            type="button"
            class="btn btn-outline-blue btn-sm"
            ${me.email && me.email_verified ? "" : "disabled"}
          >
            Forgot or Upgrading PIN? Send Email OTP
          </button>
          <form id="pin-reset-confirm-form" class="form-stack hidden" style="margin-top:10px;">
            <p id="pin-reset-email-hint" class="muted-copy" style="font-size:0.8rem; margin:0;"></p>
            <label class="field">
              <span>6-Digit Email OTP</span>
              <input id="pin-reset-otp" type="text" inputmode="numeric" maxlength="6" pattern="\\d{6}" required placeholder="6-digit OTP from email" />
            </label>
            <label class="field">
              <span>New 4-Digit PIN</span>
              <input id="pin-reset-new" type="password" inputmode="numeric" maxlength="4" pattern="\\d{4}" required placeholder="4 digits" />
            </label>
            <label class="field">
              <span>Confirm 4-Digit PIN</span>
              <input id="pin-reset-confirm" type="password" inputmode="numeric" maxlength="4" pattern="\\d{4}" required placeholder="Repeat 4 digits" />
            </label>
            <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
              <button type="submit" class="btn btn-primary btn-sm">Confirm PIN Reset</button>
              <button id="resend-pin-reset-btn" type="button" class="btn btn-outline-blue btn-sm">Resend Code</button>
              <span id="pin-reset-countdown" class="muted-copy" style="font-size:0.78rem;"></span>
            </div>
          </form>
        </div>
      </section>

      <section class="card form-stack">
        <h3>Change Password (7+ chars &amp; symbol)</h3>
        <form id="change-pw-form" class="form-stack">
          <label class="field">
            <span>Current Password</span>
            <input id="pw-current" type="password" required />
          </label>
          <label class="field">
            <span>New Password</span>
            <input id="pw-new" type="password" required minlength="7" />
          </label>
          <label class="field">
            <span>Confirm New Password</span>
            <input id="pw-confirm" type="password" required minlength="7" />
          </label>
          <button type="submit" class="btn btn-outline-blue btn-pill">Update Password</button>
        </form>
      </section>
    </div>

    <section class="card form-stack">
      <div class="section-header" style="margin-bottom:0;">
        <div>
          <h3 style="margin:0;">Account Access &amp; Session Controls</h3>
          <p class="muted-copy" style="font-size:0.82rem; margin-top:4px;">
            Activate Keep me signed in for this trusted device, or require your password whenever you reopen or sign out.
          </p>
        </div>
        <span id="settings-keep-status-badge" class="status-tag ${currentPref === "keep_signed_in" ? "active" : ""}">
          ${currentPref === "keep_signed_in" ? "Keep Signed In: On" : "Require Password"}
        </span>
      </div>

      <div class="access-pref-options" role="radiogroup" aria-label="Account access preference">
        <label class="access-pref-option">
          <input id="settings-pref-keep" type="radio" name="settings-access-pref" value="keep_signed_in" ${currentPref === "keep_signed_in" ? "checked" : ""} />
          <span class="access-pref-card">
            <strong>Keep me signed in</strong>
            <small>Activated on this device &bull; Restore session securely without re-entering password.</small>
          </span>
        </label>
        <label class="access-pref-option">
          <input id="settings-pref-pw" type="radio" name="settings-access-pref" value="require_password" ${currentPref === "require_password" ? "checked" : ""} />
          <span class="access-pref-card">
            <strong>Require password</strong>
            <small>End session when browser closes or after signing out; always require password.</small>
          </span>
        </label>
      </div>

      <div class="summary-blue-card" style="padding:12px 14px; font-size:0.8rem;">
        <div><strong>Lock App</strong> keeps your current session protected behind a password lock overlay so you can step away safely.</div>
        <div style="margin-top:4px;"><strong>Sign Out Completely</strong> revokes your server session immediately and requires your password to return.</div>
      </div>

      <div class="grid-3">
        <button id="sec-lock-btn" type="button" class="btn btn-outline-blue btn-pill">
          ${icon("lock", 16)}
          <span>Lock App</span>
        </button>
        <button id="sec-switch-btn" type="button" class="btn btn-outline-blue btn-pill">
          ${icon("userPlus", 16)}
          <span>Switch Account</span>
        </button>
        <button id="sec-logout-btn" type="button" class="btn btn-danger btn-pill">
          ${icon("logOut", 16)}
          <span>Sign Out Completely</span>
        </button>
      </div>
    </section>

    <section class="card">
      <h3>Active Sessions</h3>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Device / User Agent</th>
              <th>IP</th>
              <th>Created</th>
              <th class="num">Action</th>
            </tr>
          </thead>
          <tbody>
            ${sessions
              .map(
                (s) => `
              <tr>
                <td>${escapeHtml(s.user_agent || "Browser Session")} ${s.is_current ? '<span class="status-tag active">Current</span>' : ""}</td>
                <td>${escapeHtml(s.ip_address || "—")}</td>
                <td>${escapeHtml(formatDateTime(s.created_at))}</td>
                <td class="num">
                  ${
                    s.is_current
                      ? "Active"
                      : `<button type="button" class="btn btn-danger btn-sm" data-revoke-session="${escapeHtml(s.id)}">Revoke</button>`
                  }
                </td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </section>

    <section class="card">
      <div class="section-header" style="margin-bottom:6px;">
        <div>
          <h3 style="margin:0;">Audio &amp; Visual Feedback</h3>
          <p class="muted-copy" style="margin-top:4px;">Control the gentle chime played on confirmed internal BraveBank transfers.</p>
        </div>
        <button id="settings-sound-toggle-btn" type="button" class="btn btn-outline-blue btn-pill btn-sm">
          ${isSoundMuted() ? icon("volumeX", 16) : icon("volume2", 16)}
          <span>${isSoundMuted() ? "Sounds Muted" : "Sounds Enabled"}</span>
        </button>
      </div>
    </section>
  `;

  document.getElementById("sec-back-btn").addEventListener("click", () => {
    if (ctx.goBack) ctx.goBack("profile");
    else navigate("profile");
  });

  document.querySelectorAll('input[name="settings-access-pref"]').forEach((radio) => {
    radio.addEventListener("change", async (ev) => {
      const wantKeepSignedIn = ev.target.value === "keep_signed_in";
      try {
        const res = await apiRequest("/api/auth/session-preference", {
          method: "POST",
          body: JSON.stringify({ keep_signed_in: wantKeepSignedIn }),
        });
        const actualKeep = Boolean(res.keep_signed_in);
        if (res.access_token) appState.accessToken = res.access_token;
        if (res.csrf_token) appState.csrfToken = res.csrf_token;
        if (appState.user) appState.user.keep_signed_in = actualKeep;
        setAccessPreference(actualKeep ? "keep_signed_in" : "require_password");
        invalidateCache("profileMe");

        const badge = document.getElementById("settings-keep-status-badge");
        if (badge) {
          badge.textContent = actualKeep ? "Keep Signed In: On" : "Require Password";
          badge.classList.toggle("active", actualKeep);
        }
        showToast(
          actualKeep
            ? "Keep me signed in activated for this trusted device."
            : "Keep me signed in turned off. Password will be required on reopen or sign out.",
          "success"
        );
      } catch (err) {
        const fallbackPref = getAccessPreference();
        const prevRadio = document.getElementById(
          fallbackPref === "keep_signed_in" ? "settings-pref-keep" : "settings-pref-pw"
        );
        if (prevRadio) prevRadio.checked = true;
        showToast(err.message || "Unable to update session preference.", "error");
      }
    });
  });

  document.getElementById("sec-lock-btn").addEventListener("click", () => ctx.onLockApp?.());
  document.getElementById("sec-switch-btn").addEventListener("click", () => ctx.onSwitchAccount?.());
  document.getElementById("sec-logout-btn").addEventListener("click", () => ctx.onLogout?.());

  const settingsSoundBtn = document.getElementById("settings-sound-toggle-btn");
  if (settingsSoundBtn) {
    settingsSoundBtn.addEventListener("click", () => {
      const muted = toggleSoundMuted();
      settingsSoundBtn.innerHTML = `${muted ? icon("volumeX", 16) : icon("volume2", 16)} <span>${muted ? "Sounds Muted" : "Sounds Enabled"}</span>`;
      showToast(muted ? "Transaction sounds muted." : "Transaction sounds enabled.", "info");
    });
  }

  document.getElementById("pin-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const newPin = document.getElementById("pin-new").value.trim();
    const confirmPin = document.getElementById("pin-confirm").value.trim();
    if (!/^\d{4}$/.test(newPin) || newPin !== confirmPin) {
      showToast("New PIN must be exactly 4 numeric digits and match confirmation.", "error");
      return;
    }
    try {
      if (me.has_transaction_pin) {
        await apiRequest("/api/auth/pin/change", {
          method: "POST",
          body: JSON.stringify({
            current_pin: document.getElementById("pin-current").value.trim(),
            new_pin: newPin,
            confirm_pin: confirmPin,
          }),
        });
      } else {
        await apiRequest("/api/auth/pin/set", {
          method: "POST",
          body: JSON.stringify({
            pin: newPin,
            confirm_pin: confirmPin,
          }),
        });
      }
      invalidateCache("profileMe", "sessions");
      showToast("4-digit transaction PIN updated.", "success");
      await renderSettings(root, navigate, refreshUser, { ...ctx, forceRefresh: true });
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  let pinResetCooldownTimer = null;
  const requestPinResetBtn = document.getElementById("request-pin-reset-btn");
  const resendPinResetBtn = document.getElementById("resend-pin-reset-btn");
  const pinResetCountdownEl = document.getElementById("pin-reset-countdown");
  const pinResetHintEl = document.getElementById("pin-reset-email-hint");

  function startPinResetCooldown(seconds = 60) {
    if (pinResetCooldownTimer) clearInterval(pinResetCooldownTimer);
    let remaining = Math.max(0, Number(seconds) || 60);
    if (remaining === 0) {
      resendPinResetBtn.disabled = false;
      pinResetCountdownEl.textContent = "";
      return;
    }
    resendPinResetBtn.disabled = true;
    const formatSec = (s) => `(${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")})`;
    pinResetCountdownEl.textContent = formatSec(remaining);
    pinResetCooldownTimer = setInterval(() => {
      if (!document.body.contains(resendPinResetBtn)) {
        clearInterval(pinResetCooldownTimer);
        pinResetCooldownTimer = null;
        return;
      }
      remaining -= 1;
      if (remaining <= 0) {
        clearInterval(pinResetCooldownTimer);
        pinResetCooldownTimer = null;
        resendPinResetBtn.disabled = false;
        pinResetCountdownEl.textContent = "(00:00)";
      } else {
        pinResetCountdownEl.textContent = formatSec(remaining);
      }
    }, 1000);
  }

  async function requestPinResetEmailOtp(triggerBtn) {
    await withButtonLoading(triggerBtn, "Sending Email OTP...", async () => {
      try {
        const res = await apiRequest("/api/auth/pin/reset-request", { method: "POST" });
        document.getElementById("pin-reset-confirm-form").classList.remove("hidden");
        if (pinResetHintEl) {
          pinResetHintEl.textContent = res.masked_email
            ? `Enter the 6-digit verification code sent to ${res.masked_email}.`
            : "Enter the 6-digit verification code sent to your verified email.";
        }
        startPinResetCooldown(res.resend_cooldown_seconds || 60);
        showToast(res.message, "success");
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  requestPinResetBtn.addEventListener("click", () => requestPinResetEmailOtp(requestPinResetBtn));
  resendPinResetBtn.addEventListener("click", () => requestPinResetEmailOtp(resendPinResetBtn));

  document.getElementById("pin-reset-confirm-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const otpCode = document.getElementById("pin-reset-otp").value.trim();
    const newPin = document.getElementById("pin-reset-new").value.trim();
    const confirmPin = document.getElementById("pin-reset-confirm").value.trim();
    if (!/^\d{6}$/.test(otpCode)) {
      showToast("Enter the 6-digit verification code from your email.", "error");
      return;
    }
    if (!/^\d{4}$/.test(newPin) || newPin !== confirmPin) {
      showToast("New PIN must be exactly 4 numeric digits and match confirmation.", "error");
      return;
    }
    const submitBtn = e.target.querySelector("button[type='submit']");
    await withButtonLoading(submitBtn, "Resetting PIN...", async () => {
      try {
        const res = await apiRequest("/api/auth/pin/reset-confirm", {
          method: "POST",
          body: JSON.stringify({
            otp_code: otpCode,
            new_pin: newPin,
            confirm_pin: confirmPin,
          }),
        });
        if (pinResetCooldownTimer) {
          clearInterval(pinResetCooldownTimer);
          pinResetCooldownTimer = null;
        }
        invalidateCache("profileMe", "sessions");
        showToast(res.message, "success");
        await renderSettings(root, navigate, refreshUser, { ...ctx, forceRefresh: true });
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  });

  document.getElementById("change-pw-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await apiRequest("/api/auth/password/change", {
        method: "POST",
        body: JSON.stringify({
          current_password: document.getElementById("pw-current").value,
          new_password: document.getElementById("pw-new").value,
          confirm_password: document.getElementById("pw-confirm").value,
        }),
      });
      showToast("Password updated.", "success");
      e.target.reset();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  root.querySelectorAll("[data-revoke-session]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await apiRequest(`/api/auth/sessions/${btn.dataset.revokeSession}`, { method: "DELETE" });
      invalidateCache("sessions");
      showToast("Session revoked.", "success");
      await renderSettings(root, navigate, refreshUser, { ...ctx, forceRefresh: true });
    });
  });
}

export async function renderSettings(root, navigate, refreshUser, ctx = {}) {
  const cachedSessions = getCachedEntry("sessions", 20000);
  if (appState.user && cachedSessions && !ctx.forceRefresh) {
    drawSettingsDom(root, navigate, refreshUser, appState.user, cachedSessions.data, ctx);
    if (!cachedSessions.isFresh) {
      Promise.all([
        apiRequest("/api/auth/me", { signal: ctx.signal }),
        apiRequest("/api/auth/sessions", { signal: ctx.signal }),
      ])
        .then(([freshMe, freshSessions]) => {
          setCachedEntry("profileMe", freshMe);
          setCachedEntry("sessions", freshSessions);
          rememberAccount(freshMe);
          if (
            ctx.isActive &&
            ctx.isActive() &&
            (JSON.stringify(freshMe) !== JSON.stringify(appState.user) ||
              JSON.stringify(freshSessions) !== JSON.stringify(cachedSessions.data))
          ) {
            drawSettingsDom(root, navigate, refreshUser, freshMe, freshSessions, ctx);
          }
        })
        .catch(() => {});
    }
    return;
  }

  const [me, sessions] = await Promise.all([
    appState.user && !ctx.forceRefresh
      ? Promise.resolve(appState.user)
      : apiRequest("/api/auth/me", { signal: ctx.signal }),
    apiRequest("/api/auth/sessions", { signal: ctx.signal }),
  ]);
  if (ctx.isActive && !ctx.isActive()) return;
  setCachedEntry("profileMe", me);
  setCachedEntry("sessions", sessions);
  rememberAccount(me);
  drawSettingsDom(root, navigate, refreshUser, me, sessions, ctx);
}

function drawSupportDom(root, navigate, faqs, tickets, ctx) {
  root.innerHTML = `
    <div class="grid-2">
      <section class="card form-stack">
        <div style="display:flex; align-items:center; gap:10px;">
          <button type="button" class="back-arrow-btn" id="sup-back-btn" aria-label="Back">${icon("arrowLeft", 20)}</button>
          <h3 style="margin:0;">24/7 Support &amp; FAQs</h3>
        </div>
        <input id="faq-search" type="search" placeholder="Search FAQ..." />
        <div id="faq-list" class="form-stack"></div>
      </section>

      <section class="card form-stack">
        <h3>Message BraveBank Support</h3>
        <form id="ticket-form" class="form-stack">
          <label class="field">
            <span>Category</span>
            <select id="ticket-cat">
              <option value="transfers">Transfers</option>
              <option value="security">Account &amp; Security</option>
              <option value="bills">Bill Payments</option>
              <option value="general">General</option>
            </select>
          </label>
          <label class="field">
            <span>Subject</span>
            <input id="ticket-subj" type="text" required minlength="4" placeholder="Brief summary" />
          </label>
          <label class="field">
            <span>Message</span>
            <textarea id="ticket-msg" rows="3" required minlength="10" placeholder="Describe your request..."></textarea>
          </label>
          <button type="submit" class="btn btn-primary btn-pill">Submit Support Ticket</button>
        </form>
      </section>
    </div>

    <section class="card">
      <h3>Support Ticket History</h3>
      ${
        tickets.length
          ? `
        <div class="form-stack">
          ${tickets
            .map(
              (t) => `
            <div style="border:1px solid var(--border); border-radius:14px; padding:14px;">
              <div class="section-header" style="margin-bottom:6px;">
                <strong>${escapeHtml(t.reference)} &middot; ${escapeHtml(t.subject)}</strong>
                <span class="status-tag ${escapeHtml(t.status)}">${escapeHtml(t.status)}</span>
              </div>
              <p style="margin:0 0 6px; font-size:0.88rem;">${escapeHtml(t.message)}</p>
              <div style="background:var(--bg-light); padding:10px; border-radius:10px; font-size:0.84rem; color:var(--primary-deep);">
                <strong>BraveBank Support:</strong> ${escapeHtml(t.admin_response || "Under review.")}
              </div>
            </div>`
            )
            .join("")}
        </div>`
          : `<div class="empty-state">No support tickets yet.</div>`
      }
    </section>
  `;

  document.getElementById("sup-back-btn").addEventListener("click", () => {
    if (ctx.goBack) ctx.goBack("profile");
    else navigate("profile");
  });

  function drawFaqs(filterText = "") {
    const q = filterText.trim().toLowerCase();
    const matched = faqs.filter(
      (f) => f.question.toLowerCase().includes(q) || f.answer.toLowerCase().includes(q)
    );
    document.getElementById("faq-list").innerHTML = matched.length
      ? matched
          .map(
            (f) => `
          <div style="border-bottom:1px solid var(--border); padding-bottom:10px;">
            <strong style="font-size:0.9rem;">${escapeHtml(f.question)}</strong>
            <p class="muted-copy" style="margin-top:4px;">${escapeHtml(f.answer)}</p>
          </div>`
          )
          .join("")
      : `<div class="empty-state">No FAQ matched your search.</div>`;
  }

  drawFaqs();
  document.getElementById("faq-search").addEventListener("input", (e) => drawFaqs(e.target.value));

  document.getElementById("ticket-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await apiRequest("/api/support/tickets", {
        method: "POST",
        body: JSON.stringify({
          category: document.getElementById("ticket-cat").value,
          subject: document.getElementById("ticket-subj").value,
          message: document.getElementById("ticket-msg").value,
        }),
      });
      invalidateCache("tickets", "notifications");
      showToast("Support ticket created.", "success");
      await renderSupport(root, navigate, { ...ctx, forceRefresh: true });
    } catch (err) {
      showToast(err.message, "error");
    }
  });
}

export async function renderSupport(root, navigate, ctx = {}) {
  const cachedFaqs = getCachedEntry("faqs", 300000);
  const cachedTickets = getCachedEntry("tickets", 20000);

  if (cachedFaqs && cachedTickets && !ctx.forceRefresh) {
    drawSupportDom(root, navigate, cachedFaqs.data, cachedTickets.data, ctx);
    if (!cachedTickets.isFresh) {
      apiRequest("/api/support/tickets", { signal: ctx.signal })
        .then((freshTickets) => {
          setCachedEntry("tickets", freshTickets);
          if (
            ctx.isActive &&
            ctx.isActive() &&
            JSON.stringify(freshTickets) !== JSON.stringify(cachedTickets.data)
          ) {
            drawSupportDom(root, navigate, cachedFaqs.data, freshTickets, ctx);
          }
        })
        .catch(() => {});
    }
    return;
  }

  const [faqs, tickets] = await Promise.all([
    cachedFaqs ? Promise.resolve(cachedFaqs.data) : apiRequest("/api/support/faqs", { signal: ctx.signal }),
    apiRequest("/api/support/tickets", { signal: ctx.signal }),
  ]);
  if (ctx.isActive && !ctx.isActive()) return;
  setCachedEntry("faqs", faqs);
  setCachedEntry("tickets", tickets);
  drawSupportDom(root, navigate, faqs, tickets, ctx);
}
