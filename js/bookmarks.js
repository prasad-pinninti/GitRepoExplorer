/* ==========================================================================
   bookmarks.js — Bookmark repositories with LocalStorage persistence
   ========================================================================== */

import { showToast, renderStateBox } from "./theme.js";

const BOOKMARKS_KEY = "gitscope_bookmarks";
let changeListeners = [];

export function onBookmarksChange(fn) {
  if (typeof fn === "function") changeListeners.push(fn);
}

function notify() {
  const count = getBookmarks().length;
  changeListeners.forEach((fn) => fn(count));
}

export function getBookmarks() {
  try {
    const raw = localStorage.getItem(BOOKMARKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveBookmarks(list) {
  try {
    localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(list));
  } catch {
    showToast("Could not save bookmarks — browser storage may be full.", "error");
  }
  notify();
}

export function isBookmarked(fullName) {
  if (!fullName) return false;
  const target = fullName.toLowerCase();
  return getBookmarks().some((r) => (r.full_name || "").toLowerCase() === target);
}

function slimRepo(repo) {
  return {
    id: repo.id,
    name: repo.name,
    full_name: repo.full_name,
    description: repo.description || "",
    html_url: repo.html_url,
    homepage: repo.homepage || "",
    language: repo.language || null,
    stargazers_count: repo.stargazers_count || 0,
    forks_count: repo.forks_count || 0,
    watchers_count: repo.subscribers_count ?? repo.watchers_count ?? 0,
    open_issues_count: repo.open_issues_count || 0,
    created_at: repo.created_at,
    updated_at: repo.updated_at,
    pushed_at: repo.pushed_at,
    topics: Array.isArray(repo.topics) ? repo.topics.slice(0, 6) : [],
    owner: {
      login: repo.owner?.login || "",
      avatar_url: repo.owner?.avatar_url || "",
      html_url: repo.owner?.html_url || "",
    },
    bookmarked_at: new Date().toISOString(),
  };
}

export function toggleBookmark(repo) {
  if (!repo || !repo.full_name) return false;
  const list = getBookmarks();
  const target = repo.full_name.toLowerCase();
  const idx = list.findIndex((r) => (r.full_name || "").toLowerCase() === target);

  if (idx >= 0) {
    list.splice(idx, 1);
    saveBookmarks(list);
    showToast(`Removed ${repo.full_name} from bookmarks`, "info");
    return false;
  }

  list.unshift(slimRepo(repo));
  saveBookmarks(list);
  showToast(`Saved ${repo.full_name} to bookmarks`, "success");
  return true;
}

export function clearBookmarks() {
  saveBookmarks([]);
  showToast("All bookmarks cleared", "info");
}

export function exportBookmarksJson() {
  const list = getBookmarks();
  if (!list.length) {
    showToast("No bookmarks to export yet", "warning");
    return;
  }
  const blob = new Blob([JSON.stringify(list, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `gitscope-bookmarks-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast(`Exported ${list.length} bookmarked repositories`, "success");
}

export function renderBookmarksView({ filterText = "", createRepoCard, onExplore }) {
  const grid = document.getElementById("bookmarks-grid");
  if (!grid) return;

  const all = getBookmarks();
  const q = (filterText || "").trim().toLowerCase();
  const filtered = q
    ? all.filter(
        (r) =>
          (r.full_name || "").toLowerCase().includes(q) ||
          (r.description || "").toLowerCase().includes(q) ||
          (r.language || "").toLowerCase().includes(q)
      )
    : all;

  if (!all.length) {
    renderStateBox(grid, {
      title: "No saved projects yet",
      description: "Click the Save button on any repository card or inside a project details page to bookmark it here.",
      actionLabel: "Explore Projects",
      onAction: onExplore,
    });
    return;
  }

  if (!filtered.length) {
    renderStateBox(grid, {
      title: "No matching saved projects",
      description: `No saved repositories match "${filterText}".`,
    });
    return;
  }

  grid.replaceChildren();
  const frag = document.createDocumentFragment();
  filtered.forEach((repo) => frag.appendChild(createRepoCard(repo)));
  grid.appendChild(frag);
}
