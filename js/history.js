/* ==========================================================================
   history.js — Search history persistence in LocalStorage & view rendering
   ========================================================================== */

import { createEl, timeAgo, ICONS } from "./api.js";
import { showToast, renderStateBox } from "./theme.js";

const HISTORY_KEY = "gitscope_search_history";
const MAX_HISTORY = 30;

let changeListeners = [];

export function onHistoryChange(fn) {
  if (typeof fn === "function") changeListeners.push(fn);
}

function notify() {
  const count = getHistory().length;
  changeListeners.forEach((fn) => fn(count));
}

export function getHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveHistory(items) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage errors
  }
  notify();
}

export function addHistoryEntry({ query, type = "repo", filters = null }) {
  const cleaned = (query || "").trim();
  if (!cleaned) return;

  const existing = getHistory().filter(
    (item) => !(item.query.toLowerCase() === cleaned.toLowerCase() && item.type === type)
  );

  const entry = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    query: cleaned,
    type, // "repo" | "user" | "analytics"
    filters: filters || null,
    timestamp: new Date().toISOString(),
  };

  saveHistory([entry, ...existing].slice(0, MAX_HISTORY));
}

export function removeHistoryEntry(id) {
  const next = getHistory().filter((item) => item.id !== id);
  saveHistory(next);
}

export function clearHistory() {
  saveHistory([]);
  showToast("Search history cleared", "info");
}

function summarizeFilters(filters) {
  if (!filters) return "";
  const parts = [];
  if (filters.language) parts.push(`lang: ${filters.language}`);
  if (filters.topic) parts.push(`topic: ${filters.topic}`);
  if (filters.minStars && Number(filters.minStars) > 0) parts.push(`stars >= ${filters.minStars}`);
  if (filters.sort) parts.push(`sort: ${filters.sort}`);
  return parts.join(" • ");
}

export function renderHistoryView({ onRepeat }) {
  const container = document.getElementById("history-list");
  if (!container) return;

  const items = getHistory();
  if (!items.length) {
    renderStateBox(container, {
      title: "No search history yet",
      description: "Your repository and developer searches will appear here so you can replay them in one click.",
    });
    return;
  }

  container.replaceChildren();
  const frag = document.createDocumentFragment();

  for (const item of items) {
    const filterSummary = summarizeFilters(item.filters);
    const typeLabel = item.type === "user" ? "Developer" : item.type === "analytics" ? "Analytics" : "Repository";

    const row = createEl("div", { className: "history-item" }, [
      createEl("div", { className: "history-main" }, [
        createEl("span", {
          className: `history-type-badge${item.type === "user" || item.type === "analytics" ? " user" : ""}`,
          text: typeLabel,
        }),
        createEl("div", { className: "compact-item-text" }, [
          createEl("div", { className: "history-query", text: item.query }),
          createEl("div", {
            className: "history-meta",
            text: filterSummary ? `${filterSummary} • ${timeAgo(item.timestamp)}` : timeAgo(item.timestamp),
          }),
        ]),
      ]),
      createEl("div", { className: "history-actions" }, [
        createEl("button", {
          type: "button",
          className: "btn btn-secondary btn-xs",
          text: "Repeat",
          onClick: () => {
            if (typeof onRepeat === "function") onRepeat(item);
          },
        }),
        createEl("button", {
          type: "button",
          className: "icon-btn",
          title: "Remove from history",
          onClick: () => {
            removeHistoryEntry(item.id);
            renderHistoryView({ onRepeat });
          },
        }, [ICONS.trash(14)]),
      ]),
    ]);

    frag.appendChild(row);
  }

  container.appendChild(frag);
}
