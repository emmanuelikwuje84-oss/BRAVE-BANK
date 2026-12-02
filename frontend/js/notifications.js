/** Notifications Center screen with instant cached rendering and read state syncing. */

import { apiRequest } from "./api.js";
import { icon } from "./icons.js";
import {
  escapeHtml,
  formatDateTime,
  getCachedEntry,
  invalidateCache,
  setCachedEntry,
} from "./state.js";
import { showToast } from "./ui.js";

function drawNotificationsDom(root, navigate, refreshChrome, items, ctx) {
  const unread = items.filter((n) => !n.is_read).length;
  refreshChrome(unread);

  root.innerHTML = `
    <section class="card">
      <div class="section-header">
        <div style="display:flex; align-items:center; gap:10px;">
          <button type="button" class="back-arrow-btn" id="notif-back-btn" aria-label="Back to Home">${icon("arrowLeft", 20)}</button>
          <h3 style="margin:0;">Notifications (${unread} unread)</h3>
        </div>
        <button id="mark-all-read-btn" type="button" class="btn btn-outline-blue btn-sm">Mark All Read</button>
      </div>
      <div class="form-stack">
        ${
          items.length
            ? items
                .map(
                  (n) => `
              <div class="tx-row-item" style="background:${n.is_read ? "#fff" : "#eff6ff"}; cursor:default;">
                <div class="tx-left">
                  <div class="tx-icon-circle ${n.is_read ? "debit" : "credit"}">${icon("bell", 18)}</div>
                  <div>
                    <strong>${escapeHtml(n.title)}</strong>
                    <p style="margin:2px 0; font-size:0.86rem; color:var(--muted);">${escapeHtml(n.message)}</p>
                    <small style="color:var(--muted);">${escapeHtml(formatDateTime(n.created_at))}</small>
                  </div>
                </div>
                ${
                  n.is_read
                    ? `<span class="status-tag">Read</span>`
                    : `<button type="button" class="btn btn-outline-blue btn-sm" data-read-notif="${escapeHtml(n.id)}">Read</button>`
                }
              </div>`
                )
                .join("")
            : `<div class="empty-state">No notifications yet.</div>`
        }
      </div>
    </section>
  `;

  document.getElementById("notif-back-btn").addEventListener("click", () => {
    if (ctx.goBack) ctx.goBack("dashboard");
    else navigate("dashboard");
  });
  document.getElementById("mark-all-read-btn").addEventListener("click", async () => {
    await apiRequest("/api/notifications/read-all", { method: "POST" });
    invalidateCache("notifications", "dashboard");
    showToast("All notifications marked as read.", "success");
    await renderNotifications(root, navigate, refreshChrome, { ...ctx, forceRefresh: true });
  });

  root.querySelectorAll("[data-read-notif]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await apiRequest(`/api/notifications/${btn.dataset.readNotif}/read`, { method: "POST" });
      invalidateCache("notifications", "dashboard");
      await renderNotifications(root, navigate, refreshChrome, { ...ctx, forceRefresh: true });
    });
  });
}

export async function renderNotifications(root, navigate, refreshChrome, ctx = {}) {
  const cached = getCachedEntry("notifications", 15000);
  if (cached && !ctx.forceRefresh) {
    drawNotificationsDom(root, navigate, refreshChrome, cached.data, ctx);
    if (!cached.isFresh) {
      apiRequest("/api/notifications", { signal: ctx.signal })
        .then((fresh) => {
          setCachedEntry("notifications", fresh);
          if (ctx.isActive && ctx.isActive() && JSON.stringify(fresh) !== JSON.stringify(cached.data)) {
            drawNotificationsDom(root, navigate, refreshChrome, fresh, ctx);
          }
        })
        .catch(() => {});
    }
    return;
  }

  const items = await apiRequest("/api/notifications", { signal: ctx.signal });
  if (ctx.isActive && !ctx.isActive()) return;
  setCachedEntry("notifications", items);
  drawNotificationsDom(root, navigate, refreshChrome, items, ctx);
}
