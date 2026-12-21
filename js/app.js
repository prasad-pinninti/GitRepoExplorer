/* ==========================================================================
   app.js — Clean hash router & controller for Home, Search, Details & About
   ========================================================================== */

import { searchRepositories, getRepository, validateGitHubRepoInput, createEl } from "./api.js";
import { initTheme, toggleTheme, showToast, renderSkeletonCards, renderStateBox } from "./theme.js";
import { getHistory, addHistoryEntry } from "./history.js";
import { getBookmarks, onBookmarksChange, clearBookmarks, renderBookmarksView } from "./bookmarks.js";
import { createRepoCard, renderProjectDetailsPage } from "./repositories.js";
import { runSearchResults, getCurrentSearchState, getLastSearchHash } from "./search.js";

let popularLoaded = false;

function updateSavedCountBadge() {
  const count = getBookmarks().length;
  const badge = document.getElementById("nav-saved-count");
  if (badge) {
    badge.textContent = String(count);
    badge.hidden = count === 0;
  }

  const savedCountText = document.getElementById("saved-count");
  if (savedCountText) {
    savedCountText.textContent = count
      ? `${count} saved ${count === 1 ? "repository" : "repositories"} stored locally in your browser.`
      : "Your bookmarked GitHub repositories stored locally in this browser.";
  }

  const clearBtn = document.getElementById("saved-clear-btn");
  if (clearBtn) clearBtn.hidden = count === 0;
}

function renderSavedPage() {
  updateSavedCountBadge();
  renderBookmarksView({
    createRepoCard: buildCard,
    onExplore: () => navigateTo("#/search?q=popular"),
  });
}

function buildCard(repo) {
  return createRepoCard(repo, {
    onOpenDetails: (selectedRepo) => {
      const owner = selectedRepo.owner?.login || (selectedRepo.full_name || "").split("/")[0];
      const name = selectedRepo.name || (selectedRepo.full_name || "").split("/")[1];
      if (!owner || !name) return;
      navigateTo(`#/repo/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`);
    },
    onBookmarkToggle: () => {
      updateSavedCountBadge();
      if (document.getElementById("view-saved")?.classList.contains("active")) {
        renderSavedPage();
      }
    },
  });
}

function navigateTo(hash) {
  if (window.location.hash === hash) {
    handleRoute();
  } else {
    window.location.hash = hash;
  }
}

function goToSearch(query, { language = "", sort = "stars" } = {}) {
  const cleaned = (query || "").trim();
  const params = new URLSearchParams({ q: cleaned || "popular" });
  if (language) params.set("lang", language);
  if (sort && sort !== "stars") params.set("sort", sort);
  navigateTo(`#/search?${params.toString()}`);
}

function setActiveView(viewId) {
  document.querySelectorAll(".view").forEach((section) => {
    section.classList.toggle("active", section.id === viewId);
  });

  const homeLink = document.getElementById("nav-home-link");
  const exploreLink = document.getElementById("nav-explore-link");
  const savedLink = document.getElementById("nav-saved-link");
  const aboutLink = document.getElementById("nav-about-link");
  if (homeLink) homeLink.classList.toggle("active", viewId === "view-home");
  if (exploreLink) exploreLink.classList.toggle("active", viewId === "view-results");
  if (savedLink) savedLink.classList.toggle("active", viewId === "view-saved");
  if (aboutLink) aboutLink.classList.toggle("active", viewId === "view-about");

  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function loadHomePopularProjects() {
  const grid = document.getElementById("home-popular-grid");
  if (!grid) return;

  popularLoaded = true;
  renderSkeletonCards(grid, 6);

  try {
    const data = await searchRepositories({
      query: "stars:>40000",
      sort: "stars",
      order: "desc",
      page: 1,
      perPage: 6,
    });
    const items = Array.isArray(data?.items) ? data.items : [];
    if (!items.length) {
      renderStateBox(grid, {
        title: "No popular projects loaded",
        description: "Please try refreshing the page.",
      });
      return;
    }

    grid.replaceChildren();
    const frag = document.createDocumentFragment();
    items.forEach((repo) => frag.appendChild(buildCard(repo)));
    grid.appendChild(frag);
  } catch (err) {
    popularLoaded = false;
    renderStateBox(grid, {
      title: "Couldn't load popular projects",
      description: err.message || "Please check your connection and try again.",
      isError: true,
      actionLabel: "Retry",
      onAction: () => loadHomePopularProjects(),
    });
  }
}

function renderHomeHistoryDropdown() {
  const dropdown = document.getElementById("home-history-dropdown");
  const input = document.getElementById("home-search-input");
  if (!dropdown || !input) return;

  const q = input.value.trim().toLowerCase();
  const recent = getHistory()
    .filter((item) => item.type === "repo" && (!q || item.query.toLowerCase().includes(q)))
    .slice(0, 5);

  if (!recent.length) {
    dropdown.hidden = true;
    return;
  }

  dropdown.replaceChildren(
    createEl("div", { className: "history-dropdown-label", text: "Recent searches" }),
    ...recent.map((item) =>
      createEl(
        "button",
        {
          type: "button",
          className: "history-dropdown-item",
          onClick: () => {
            dropdown.hidden = true;
            input.value = item.query;
            goToSearch(item.query);
          },
        },
        [
          createEl("span", { text: item.query }),
          createEl("span", { className: "history-dropdown-meta", text: "Search →" }),
        ]
      )
    )
  );
  dropdown.hidden = false;
}

function handleRoute() {
  const rawHash = window.location.hash || "#/";
  const cleaned = rawHash.replace(/^#/, "");
  const [pathPart, queryString = ""] = cleaned.split("?");
  const path = pathPart || "/";

  if (path === "/search") {
    const params = new URLSearchParams(queryString);
    const q = params.get("q") || "popular";
    const lang = params.get("lang") || "";
    const sort = params.get("sort") || "stars";
    setActiveView("view-results");
    runSearchResults({
      query: q,
      language: lang,
      sort,
      append: false,
      recordHistory: true,
      createRepoCard: buildCard,
    });
    return;
  }

  if (path.startsWith("/repo/")) {
    const segments = path.replace(/^\/repo\//, "").split("/").filter(Boolean);
    if (segments.length >= 2) {
      const owner = decodeURIComponent(segments[0]);
      const repoName = decodeURIComponent(segments[1]);
      setActiveView("view-details");
      renderProjectDetailsPage(owner, repoName);
      return;
    }
  }

  if (path === "/saved") {
    setActiveView("view-saved");
    renderSavedPage();
    return;
  }

  if (path === "/about") {
    setActiveView("view-about");
    return;
  }

  // Default: Homepage
  setActiveView("view-home");
  if (!popularLoaded) {
    loadHomePopularProjects();
  }
}

function bindEvents() {
  // Theme toggle
  const themeBtn = document.getElementById("theme-toggle-btn");
  if (themeBtn) themeBtn.addEventListener("click", toggleTheme);

  // Home search form
  const homeForm = document.getElementById("home-search-form");
  const homeInput = document.getElementById("home-search-input");
  const homeClear = document.getElementById("home-search-clear");
  const homeDropdown = document.getElementById("home-history-dropdown");

  if (homeForm && homeInput) {
    homeForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (homeDropdown) homeDropdown.hidden = true;
      goToSearch(homeInput.value || "popular");
    });

    homeInput.addEventListener("focus", renderHomeHistoryDropdown);
    homeInput.addEventListener("input", () => {
      if (homeClear) homeClear.hidden = !homeInput.value;
      renderHomeHistoryDropdown();
    });
    homeInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && homeDropdown) homeDropdown.hidden = true;
    });
  }

  if (homeClear && homeInput) {
    homeClear.addEventListener("click", () => {
      homeInput.value = "";
      homeClear.hidden = true;
      homeInput.focus();
      renderHomeHistoryDropdown();
    });
  }

  document.addEventListener("click", (e) => {
    if (homeDropdown && homeForm && !homeForm.contains(e.target)) {
      homeDropdown.hidden = true;
    }
  });

  // Suggestion chips on homepage
  document.querySelectorAll(".suggestion-chip[data-suggest]").forEach((chip) => {
    chip.addEventListener("click", () => goToSearch(chip.dataset.suggest));
  });

  // Repository URL Analyzer on homepage
  const analyzerForm = document.getElementById("url-analyzer-form");
  const analyzerInput = document.getElementById("url-analyzer-input");
  const analyzerBtn = document.getElementById("url-analyzer-btn");
  const analyzerSpinner = document.getElementById("url-analyzer-spinner");
  const analyzerBtnText = document.getElementById("url-analyzer-btn-text");
  const analyzerError = document.getElementById("analyzer-error");

  const setAnalyzerLoading = (loading) => {
    if (analyzerBtn) analyzerBtn.disabled = loading;
    if (analyzerInput) analyzerInput.disabled = loading;
    if (analyzerSpinner) analyzerSpinner.hidden = !loading;
    if (analyzerBtnText) analyzerBtnText.textContent = loading ? "Analyzing..." : "Analyze Repository";
  };

  const showAnalyzerError = (message) => {
    if (!analyzerError) return;
    if (!message) {
      analyzerError.hidden = true;
      analyzerError.textContent = "";
      return;
    }
    analyzerError.textContent = message;
    analyzerError.hidden = false;
  };

  const runUrlAnalysis = async (rawValue) => {
    const parsed = validateGitHubRepoInput(rawValue);
    if (!parsed.ok) {
      showAnalyzerError(parsed.error);
      if (analyzerInput) analyzerInput.focus();
      return;
    }

    showAnalyzerError("");
    setAnalyzerLoading(true);
    try {
      // Pre-validate against GitHub API so 404/private/rate-limit errors surface clearly before navigating
      await getRepository(parsed.owner, parsed.repo);
      addHistoryEntry({ query: `${parsed.owner}/${parsed.repo}`, type: "repo" });
      showToast(`Opened ${parsed.owner}/${parsed.repo}`, "success");
      navigateTo(`#/repo/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`);
    } catch (err) {
      if (err.status === 404) {
        showAnalyzerError(`Repository "${parsed.owner}/${parsed.repo}" was not found. It may be private, deleted, or misspelled.`);
      } else if (err.isRateLimit) {
        showAnalyzerError(err.message);
      } else if (err.status === 403) {
        showAnalyzerError("Access forbidden. This repository may be private or restricted.");
      } else {
        showAnalyzerError(err.message || "Network error while contacting GitHub API. Please try again.");
      }
    } finally {
      setAnalyzerLoading(false);
    }
  };

  if (analyzerForm && analyzerInput) {
    analyzerForm.addEventListener("submit", (e) => {
      e.preventDefault();
      runUrlAnalysis(analyzerInput.value);
    });
    analyzerInput.addEventListener("input", () => {
      if (analyzerError && !analyzerError.hidden) showAnalyzerError("");
    });
  }

  // Results page search bar & controls
  const resultsForm = document.getElementById("results-search-form");
  const resultsInput = document.getElementById("results-search-input");
  const langSelect = document.getElementById("results-language");
  const sortSelect = document.getElementById("results-sort");
  const loadMoreBtn = document.getElementById("results-load-more-btn");

  if (resultsForm && resultsInput) {
    resultsForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const state = getCurrentSearchState();
      goToSearch(resultsInput.value || "popular", {
        language: state.language,
        sort: state.sort,
      });
    });
  }

  if (langSelect) {
    langSelect.addEventListener("change", () => {
      const state = getCurrentSearchState();
      goToSearch(state.displayQuery || "popular", {
        language: langSelect.value,
        sort: sortSelect ? sortSelect.value : state.sort,
      });
    });
  }

  if (sortSelect) {
    sortSelect.addEventListener("change", () => {
      const state = getCurrentSearchState();
      goToSearch(state.displayQuery || "popular", {
        language: langSelect ? langSelect.value : state.language,
        sort: sortSelect.value,
      });
    });
  }

  if (loadMoreBtn) {
    loadMoreBtn.addEventListener("click", () => {
      const state = getCurrentSearchState();
      runSearchResults({
        query: state.displayQuery || "popular",
        language: state.language,
        sort: state.sort,
        append: true,
        recordHistory: false,
        createRepoCard: buildCard,
      });
    });
  }

  // Clear all saved projects
  const savedClearBtn = document.getElementById("saved-clear-btn");
  if (savedClearBtn) {
    savedClearBtn.addEventListener("click", () => {
      if (!getBookmarks().length) return;
      clearBookmarks();
      renderSavedPage();
    });
  }

  // Details page back button
  const detailsBack = document.getElementById("details-back-btn");
  if (detailsBack) {
    detailsBack.addEventListener("click", () => {
      navigateTo(getLastSearchHash());
    });
  }

  // Press "/" anywhere to focus active search input
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      e.preventDefault();
      const resultsView = document.getElementById("view-results");
      if (resultsView && resultsView.classList.contains("active") && resultsInput) {
        resultsInput.focus();
      } else if (homeInput) {
        if (!document.getElementById("view-home")?.classList.contains("active")) {
          navigateTo("#/");
        }
        setTimeout(() => homeInput.focus(), 40);
      }
    }
  });

  window.addEventListener("hashchange", handleRoute);
}

function bootstrap() {
  initTheme();
  onBookmarksChange(() => updateSavedCountBadge());
  bindEvents();
  updateSavedCountBadge();
  handleRoute();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap);
} else {
  bootstrap();
}
