/* ==========================================================================
   trending.js — Trending repositories by timeframe, mode & language + ranking
   ========================================================================== */

import { searchRepositories, formatNumber } from "./api.js";
import { showToast, renderSkeletonCards, renderStateBox } from "./theme.js";

let initialized = false;
let callbacks = {};
const state = {
  range: "weekly",
  mode: "created",
  language: "",
  loaded: false,
};

function getDateSince(range) {
  const d = new Date();
  if (range === "daily") d.setDate(d.getDate() - 1);
  else if (range === "monthly") d.setDate(d.getDate() - 30);
  else d.setDate(d.getDate() - 7);
  return d.toISOString().slice(0, 10);
}

export async function loadTrendingRepositories({ forceRefresh = false } = {}) {
  const grid = document.getElementById("trending-results-grid");
  const meta = document.getElementById("trending-results-meta");
  if (!grid || !meta) return;

  const since = getDateSince(state.range);
  const qualifier = state.mode === "pushed" ? `pushed:>${since} stars:>500` : `created:>${since}`;
  const langPart = state.language ? ` language:"${state.language}"` : "";
  const query = `${qualifier}${langPart}`;

  renderSkeletonCards(grid, 9);
  meta.textContent = `Fetching ${state.range} trending repositories...`;

  try {
    let data = await searchRepositories({
      query,
      sort: "stars",
      order: "desc",
      perPage: 12,
      page: 1,
      useCache: !forceRefresh,
    });
    let items = Array.isArray(data?.items) ? data.items : [];
    let usedFallback = false;

    // If strict date window returns empty (e.g. client clock ahead of GitHub server clock), fall back to live popular recently updated repos
    if (!items.length) {
      usedFallback = true;
      const fallbackQuery = `stars:>1000${langPart}`;
      data = await searchRepositories({
        query: fallbackQuery,
        sort: state.mode === "pushed" ? "updated" : "stars",
        order: "desc",
        perPage: 12,
        page: 1,
        useCache: !forceRefresh,
      });
      items = Array.isArray(data?.items) ? data.items : [];
    }

    state.loaded = true;

    if (!items.length) {
      meta.textContent = "No trending repositories found for this filter.";
      renderStateBox(grid, {
        title: "No trending repositories",
        description: "Try expanding the timeframe to This Week or This Month, or select All languages.",
      });
      return;
    }

    const totalStars = items.reduce((s, r) => s + (r.stargazers_count || 0), 0);
    if (usedFallback) {
      const langLabel = state.language ? ` in ${state.language}` : "";
      meta.textContent = `Showing top active repositories${langLabel} • ${items.length} projects • ${formatNumber(totalStars)} combined stars`;
    } else {
      const modeLabel = state.mode === "pushed" ? "Recently updated" : "Created";
      meta.textContent = `${modeLabel} since ${since} • ${items.length} projects • ${formatNumber(totalStars)} combined stars`;
    }

    grid.replaceChildren();
    const frag = document.createDocumentFragment();
    items.forEach((repo, idx) => frag.appendChild(callbacks.createRepoCard(repo, { rank: idx + 1 })));
    grid.appendChild(frag);
  } catch (err) {
    meta.textContent = "Could not load trending repositories";
    showToast(err.message || "Failed to load trending repos", "error");
    renderStateBox(grid, {
      title: "Unable to load trending repositories",
      description: err.message || "GitHub API request failed.",
      isError: true,
      actionLabel: "Retry",
      onAction: () => loadTrendingRepositories({ forceRefresh: true }),
    });
  }
}

export function initTrendingModule(opts = {}) {
  callbacks = opts;
  if (initialized) return;
  initialized = true;

  document.querySelectorAll("#view-trending [data-range]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.range === state.range);
    btn.addEventListener("click", () => {
      state.range = btn.dataset.range;
      document.querySelectorAll("#view-trending [data-range]").forEach((b) =>
        b.classList.toggle("active", b.dataset.range === state.range)
      );
      loadTrendingRepositories();
    });
  });

  const modeEl = document.getElementById("trending-mode");
  if (modeEl) {
    modeEl.addEventListener("change", () => {
      state.mode = modeEl.value;
      loadTrendingRepositories();
    });
  }

  const langEl = document.getElementById("trending-language");
  if (langEl) {
    langEl.addEventListener("change", () => {
      state.language = langEl.value;
      loadTrendingRepositories();
    });
  }
}

export function ensureInitialTrending() {
  if (!state.loaded) loadTrendingRepositories();
}
