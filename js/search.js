/* ==========================================================================
   search.js — Simple Google-like GitHub search results (10 initial + load more)
   ========================================================================== */

import { searchRepositories, formatNumber } from "./api.js";
import { addHistoryEntry } from "./history.js";
import { showToast, renderSkeletonCards, renderStateBox } from "./theme.js";

const PAGE_SIZE = 10;

let currentController = null;
let lastQueryState = {
  displayQuery: "",
  language: "",
  sort: "stars",
  page: 1,
  loadedCount: 0,
  totalCount: 0,
};

function buildApiQuery(displayQuery, language) {
  let q = (displayQuery || "").trim();
  const lower = q.toLowerCase();

  // Map friendly phrases into cleaner GitHub search terms for higher relevance
  if (!q || lower === "popular" || lower === "popular projects") {
    q = "stars:>10000";
  } else if (lower === "ai/ml projects" || lower === "ai/ml") {
    q = "machine learning ai";
  } else {
    // Strip trailing "projects" word only if other meaningful keywords exist (helps GitHub match repo names & topics)
    const stripped = q.replace(/\bprojects?\b$/i, "").trim();
    if (stripped.length >= 2) q = stripped;
  }

  if (language) {
    q += ` language:"${language}"`;
  }
  return q;
}

export function getLastSearchHash() {
  if (!lastQueryState.displayQuery) return "#/";
  const params = new URLSearchParams({ q: lastQueryState.displayQuery });
  if (lastQueryState.language) params.set("lang", lastQueryState.language);
  if (lastQueryState.sort && lastQueryState.sort !== "stars") params.set("sort", lastQueryState.sort);
  return `#/search?${params.toString()}`;
}

export async function runSearchResults({
  query = "popular",
  language = "",
  sort = "stars",
  append = false,
  recordHistory = true,
  createRepoCard,
}) {
  const titleEl = document.getElementById("results-title");
  const countEl = document.getElementById("results-count");
  const grid = document.getElementById("results-grid");
  const searchInput = document.getElementById("results-search-input");
  const langSelect = document.getElementById("results-language");
  const sortSelect = document.getElementById("results-sort");
  const loadMoreWrap = document.getElementById("results-load-more-wrap");
  const loadMoreBtn = document.getElementById("results-load-more-btn");

  if (!grid || !countEl || !titleEl) return;

  const displayQuery = (query || "popular").trim();
  const isPopularBrowse = displayQuery.toLowerCase() === "popular";

  if (!append) {
    lastQueryState = {
      displayQuery,
      language,
      sort,
      page: 1,
      loadedCount: 0,
      totalCount: 0,
    };
  } else {
    lastQueryState.page += 1;
  }

  if (searchInput) searchInput.value = isPopularBrowse ? "" : displayQuery;
  if (langSelect) langSelect.value = language;
  if (sortSelect) sortSelect.value = sort;

  titleEl.textContent = isPopularBrowse ? "Explore Popular Projects" : `Results for "${displayQuery}"`;

  const apiQuery = buildApiQuery(displayQuery, language);

  if (currentController) currentController.abort();
  currentController = new AbortController();

  if (!append) {
    renderSkeletonCards(grid, 6);
    if (loadMoreWrap) loadMoreWrap.hidden = true;
    countEl.textContent = "Searching GitHub repositories...";
  } else if (loadMoreBtn) {
    loadMoreBtn.disabled = true;
    loadMoreBtn.textContent = "Loading...";
  }

  if (recordHistory && !append && !isPopularBrowse) {
    addHistoryEntry({ query: displayQuery, type: "repo" });
  }

  try {
    const data = await searchRepositories({
      query: apiQuery,
      sort: sort === "updated" ? "updated" : "stars",
      order: "desc",
      page: lastQueryState.page,
      perPage: PAGE_SIZE,
      signal: currentController.signal,
    });

    const items = Array.isArray(data?.items) ? data.items : [];
    const totalRaw = Number(data?.total_count || items.length);
    const totalAccessible = Math.min(totalRaw, 1000);
    lastQueryState.totalCount = totalAccessible;

    if (!append) {
      grid.replaceChildren();
    }

    if (!append && !items.length) {
      countEl.textContent = "0 matching repositories";
      if (loadMoreWrap) loadMoreWrap.hidden = true;
      renderStateBox(grid, {
        title: "No projects found",
        description: `We couldn't find repositories matching "${displayQuery}". Try another keyword or switch language to All languages.`,
      });
      return;
    }

    const frag = document.createDocumentFragment();
    items.forEach((repo) => frag.appendChild(createRepoCard(repo)));
    grid.appendChild(frag);

    lastQueryState.loadedCount += items.length;

    const filterNote = language ? ` in ${language}` : "";
    countEl.textContent = `${formatNumber(totalRaw)} matching repositories${filterNote} · showing ${lastQueryState.loadedCount}`;

    if (loadMoreWrap && loadMoreBtn) {
      const hasMore = lastQueryState.loadedCount < totalAccessible && items.length === PAGE_SIZE;
      loadMoreWrap.hidden = !hasMore;
      loadMoreBtn.disabled = false;
      loadMoreBtn.textContent = "Load 10 more projects";
    }
  } catch (err) {
    if (err.name === "AbortError") return;
    showToast(err.message || "Search failed", "error");
    if (!append) {
      countEl.textContent = "Could not load results";
      if (loadMoreWrap) loadMoreWrap.hidden = true;
      renderStateBox(grid, {
        title: "Search failed",
        description: err.message || "GitHub API request failed. Please try again in a moment.",
        isError: true,
        actionLabel: "Retry",
        onAction: () =>
          runSearchResults({
            query: displayQuery,
            language,
            sort,
            append: false,
            recordHistory: false,
            createRepoCard,
          }),
      });
    } else if (loadMoreBtn) {
      lastQueryState.page = Math.max(1, lastQueryState.page - 1);
      loadMoreBtn.disabled = false;
      loadMoreBtn.textContent = "Load 10 more projects";
    }
  }
}

export function getCurrentSearchState() {
  return { ...lastQueryState };
}
