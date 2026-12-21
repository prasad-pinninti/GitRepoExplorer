/* ==========================================================================
   theme.js — Light (default) / dark theme toggle, toasts & UI state helpers
   ========================================================================== */

import { createEl } from "./api.js";

const THEME_KEY = "gitscope_ui_theme";

export function getTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Ignore storage issues
  }
  return "light"; // Pure white minimalist default
}

export function applyTheme(theme) {
  const valid = theme === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", valid);
  try {
    localStorage.setItem(THEME_KEY, valid);
  } catch {
    // Ignore
  }
}

export function toggleTheme() {
  const next = getTheme() === "light" ? "dark" : "light";
  applyTheme(next);
  showToast(`Switched to ${next} mode`, "info");
  return next;
}

export function initTheme() {
  applyTheme(getTheme());
}

export function showToast(message, type = "info", durationMs = 2800) {
  const container = document.getElementById("toast-container");
  if (!container) return;

  const toast = createEl("div", { className: `toast ${type}` }, [
    createEl("span", { text: message }),
  ]);

  container.appendChild(toast);
  while (container.children.length > 3) {
    container.firstElementChild.remove();
  }

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(8px)";
    toast.style.transition = "opacity 180ms ease, transform 180ms ease";
    setTimeout(() => toast.remove(), 200);
  }, durationMs);
}

export function renderSkeletonCards(container, count = 6) {
  if (!container) return;
  container.replaceChildren();
  const frag = document.createDocumentFragment();
  for (let i = 0; i < count; i++) {
    frag.appendChild(
      createEl("div", { className: "skeleton-card", attrs: { "aria-hidden": "true" } }, [
        createEl("div", { className: "sk-row" }, [
          createEl("div", { className: "skeleton sk-avatar" }),
          createEl("div", { className: "sk-col" }, [
            createEl("div", { className: "skeleton sk-line-lg" }),
            createEl("div", { className: "skeleton sk-line-sm" }),
          ]),
        ]),
        createEl("div", { className: "skeleton sk-line-full" }),
        createEl("div", { className: "skeleton sk-line-mid" }),
        createEl("div", { className: "sk-row" }, [
          createEl("div", { className: "skeleton sk-line-sm" }),
        ]),
      ])
    );
  }
  container.appendChild(frag);
}

export function renderStateBox(container, { title, description, isError = false, actionLabel = "", onAction = null }) {
  if (!container) return;
  container.replaceChildren();
  const children = [
    createEl("h3", { className: "state-title", text: title }),
    createEl("p", { className: "state-desc", text: description }),
  ];
  if (actionLabel && typeof onAction === "function") {
    children.push(
      createEl("button", {
        type: "button",
        className: "btn btn-outline",
        text: actionLabel,
        onClick: onAction,
      })
    );
  }
  container.appendChild(createEl("div", { className: `state-box${isError ? " error" : ""}` }, children));
}
