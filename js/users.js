/* ==========================================================================
   users.js — Developer search, discovery, and full profile explorer
   ========================================================================== */

import {
  searchUsers,
  getUser,
  getUserRepos,
  formatNumber,
  formatDate,
  sanitizeUrl,
  FALLBACK_AVATAR,
  createEl,
  ICONS,
} from "./api.js";
import { addHistoryEntry } from "./history.js";
import { showToast, renderSkeletonCards, renderStateBox } from "./theme.js";

let currentController = null;
let initialized = false;
let callbacks = {};

export function createCompactUserItem(user, { onSelectUser } = {}) {
  return createEl("div", { className: "compact-item" }, [
    createEl("div", { className: "compact-item-main" }, [
      createEl("img", {
        className: "repo-avatar",
        src: user.avatar_url || FALLBACK_AVATAR,
        alt: user.login || "",
        attrs: { width: 32, height: 32, loading: "lazy" },
      }),
      createEl("div", { className: "compact-item-text" }, [
        createEl("button", {
          type: "button",
          className: "compact-item-title",
          text: user.login || "developer",
          onClick: () => {
            if (typeof onSelectUser === "function") onSelectUser(user.login);
          },
        }),
        createEl("div", { className: "compact-item-sub", text: user.type || "User" }),
      ]),
    ]),
    createEl("button", {
      type: "button",
      className: "btn btn-ghost btn-xs",
      text: "Profile",
      onClick: () => {
        if (typeof onSelectUser === "function") onSelectUser(user.login);
      },
    }),
  ]);
}

function createUserCard(user) {
  return createEl("article", { className: "user-card" }, [
    createEl("div", { className: "user-card-header" }, [
      createEl("img", {
        className: "user-avatar-lg",
        src: user.avatar_url || FALLBACK_AVATAR,
        alt: `${user.login} avatar`,
        attrs: { width: 52, height: 52, loading: "lazy" },
      }),
      createEl("div", { className: "compact-item-text" }, [
        createEl("div", { className: "user-card-name", text: user.login }),
        createEl("div", { className: "user-card-login", text: user.type === "Organization" ? "Organization" : `@${user.login}` }),
      ]),
    ]),
    createEl("div", { className: "user-card-actions" }, [
      createEl("button", {
        type: "button",
        className: "btn btn-secondary btn-xs",
        text: "View Profile",
        onClick: () => loadDeveloperProfile(user.login),
      }),
      createEl("button", {
        type: "button",
        className: "btn btn-ghost btn-xs",
        text: "Analytics",
        onClick: () => {
          if (typeof callbacks.onAnalyzeUser === "function") callbacks.onAnalyzeUser(user.login);
        },
      }),
      createEl(
        "a",
        {
          className: "btn btn-ghost btn-xs",
          href: sanitizeUrl(user.html_url, "https://github.com"),
          target: "_blank",
          rel: "noopener noreferrer",
        },
        ["GitHub", ICONS.external(11)]
      ),
    ]),
  ]);
}

export async function searchDevelopers(query, { recordHistory = true } = {}) {
  const cleaned = (query || "").trim();
  const grid = document.getElementById("users-results-grid");
  const meta = document.getElementById("users-results-meta");
  const input = document.getElementById("user-search-input");
  if (!grid || !meta) return;

  if (!cleaned) {
    renderStateBox(grid, {
      title: "Enter a developer username",
      description: "Type a GitHub username or keyword above to discover developer profiles.",
    });
    return;
  }

  if (input && input.value !== cleaned) input.value = cleaned;

  if (currentController) currentController.abort();
  currentController = new AbortController();

  renderSkeletonCards(grid, 6);
  meta.textContent = `Searching developers matching "${cleaned}"...`;

  if (recordHistory) {
    addHistoryEntry({ query: cleaned, type: "user" });
  }

  try {
    const data = await searchUsers({ query: cleaned, perPage: 12, signal: currentController.signal });
    const items = Array.isArray(data?.items) ? data.items : [];

    meta.textContent = `Found ${formatNumber(data?.total_count || items.length)} developer${data?.total_count === 1 ? "" : "s"} for "${cleaned}"`;

    if (!items.length) {
      renderStateBox(grid, {
        title: "No developers found",
        description: `No GitHub users matched "${cleaned}". Check spelling or try another username.`,
      });
      return;
    }

    grid.replaceChildren();
    const frag = document.createDocumentFragment();
    items.forEach((user) => frag.appendChild(createUserCard(user)));
    grid.appendChild(frag);
  } catch (err) {
    if (err.name === "AbortError") return;
    meta.textContent = "Search failed";
    showToast(err.message || "Failed to search developers", "error");
    renderStateBox(grid, {
      title: "Developer search failed",
      description: err.message || "Could not load users from GitHub API.",
      isError: true,
      actionLabel: "Retry",
      onAction: () => searchDevelopers(cleaned, { recordHistory: false }),
    });
  }
}

export async function loadDeveloperProfile(username, { recordHistory = true } = {}) {
  const cleaned = (username || "").trim().replace(/^@/, "");
  const container = document.getElementById("user-profile-container");
  const input = document.getElementById("user-search-input");
  if (!container) return;

  if (!cleaned) {
    showToast("Please enter a GitHub username", "warning");
    return;
  }

  if (input) input.value = cleaned;

  container.hidden = false;
  container.replaceChildren(
    createEl("div", { className: "profile-panel" }, [
      createEl("div", { className: "skeleton sk-line-lg" }),
      createEl("p", { className: "state-desc", text: `Loading profile for @${cleaned}...` }),
    ])
  );

  container.scrollIntoView({ behavior: "smooth", block: "nearest" });

  if (recordHistory) {
    addHistoryEntry({ query: cleaned, type: "user" });
  }

  try {
    const [profile, repos] = await Promise.all([
      getUser(cleaned),
      getUserRepos(cleaned, { sort: "updated", perPage: 30 }),
    ]);

    const popularRepos = Array.isArray(repos)
      ? [...repos].sort((a, b) => (b.stargazers_count || 0) - (a.stargazers_count || 0)).slice(0, 6)
      : [];

    const totalStarsLoaded = Array.isArray(repos)
      ? repos.reduce((sum, r) => sum + (r.stargazers_count || 0), 0)
      : 0;

    const blogUrl = profile.blog
      ? /^https?:\/\//i.test(profile.blog)
        ? profile.blog
        : `https://${profile.blog}`
      : "";

    const panel = createEl("div", { className: "profile-panel profile-with-banner" }, [
      createEl("div", { className: "profile-banner", attrs: { "aria-hidden": "true" } }),
      createEl("div", { className: "profile-inner" }, [
        createEl("div", { className: "profile-header" }, [
          createEl("img", {
            className: "profile-avatar profile-avatar-ring",
            src: profile.avatar_url || FALLBACK_AVATAR,
            alt: `${profile.login} profile picture`,
            attrs: { width: 92, height: 92 },
          }),
        createEl("div", { className: "profile-info" }, [
          createEl("h2", { className: "profile-name", text: profile.name || profile.login }),
          createEl("div", { className: "profile-login", text: `@${profile.login}` }),
          createEl("p", { className: "profile-bio", text: profile.bio || "No bio provided." }),
          createEl("div", { className: "profile-meta-list" }, [
            profile.location ? createEl("span", { className: "profile-meta-item" }, [ICONS.location(14), profile.location]) : null,
            profile.company ? createEl("span", { className: "profile-meta-item" }, [ICONS.building(14), profile.company]) : null,
            blogUrl
              ? createEl(
                  "a",
                  {
                    className: "profile-meta-item",
                    href: sanitizeUrl(blogUrl, "#"),
                    target: "_blank",
                    rel: "noopener noreferrer",
                  },
                  [ICONS.link(14), profile.blog]
                )
              : null,
            profile.created_at
              ? createEl("span", { className: "profile-meta-item" }, [ICONS.calendar(14), `Joined ${formatDate(profile.created_at)}`])
              : null,
          ]),
          createEl("div", { className: "modal-actions-row" }, [
            createEl(
              "a",
              {
                className: "btn btn-primary btn-sm",
                href: sanitizeUrl(profile.html_url, "https://github.com"),
                target: "_blank",
                rel: "noopener noreferrer",
              },
              ["GitHub Profile", ICONS.external(12)]
            ),
            createEl("button", {
              type: "button",
              className: "btn btn-secondary btn-sm",
              text: "Open Analytics",
              onClick: () => {
                if (typeof callbacks.onAnalyzeUser === "function") callbacks.onAnalyzeUser(profile.login);
              },
            }),
            createEl("button", {
              type: "button",
              className: "btn btn-ghost btn-sm",
              text: "Close Profile",
              onClick: () => {
                container.hidden = true;
                container.replaceChildren();
              },
            }),
          ]),
        ]),
      ]),

      createEl("div", { className: "profile-stats" }, [
        createEl("div", { className: "profile-stat-box" }, [
          createEl("div", { className: "profile-stat-val", text: formatNumber(profile.public_repos) }),
          createEl("div", { className: "profile-stat-lbl", text: "Public Repos" }),
        ]),
        createEl("div", { className: "profile-stat-box" }, [
          createEl("div", { className: "profile-stat-val", text: formatNumber(profile.followers) }),
          createEl("div", { className: "profile-stat-lbl", text: "Followers" }),
        ]),
        createEl("div", { className: "profile-stat-box" }, [
          createEl("div", { className: "profile-stat-val", text: formatNumber(profile.following) }),
          createEl("div", { className: "profile-stat-lbl", text: "Following" }),
        ]),
        createEl("div", { className: "profile-stat-box" }, [
          createEl("div", { className: "profile-stat-val", text: formatNumber(totalStarsLoaded) }),
          createEl("div", { className: "profile-stat-lbl", text: "Stars (recent 30)" }),
        ]),
      ]),

      createEl("h3", { className: "section-title", text: "Popular Repositories" }),
      popularRepos.length
        ? createEl(
            "div",
            { className: "repo-grid", attrs: { style: "margin-top:12px" } },
            popularRepos.map((repo) =>
              callbacks.createRepoCard ? callbacks.createRepoCard({ ...repo, owner: repo.owner || { login: profile.login, avatar_url: profile.avatar_url } }) : null
            )
          )
        : createEl("p", { className: "state-desc", text: "No public repositories found for this developer." }),
      ]),
    ]);

    container.replaceChildren(panel);
  } catch (err) {
    showToast(err.status === 404 ? `User "@${cleaned}" not found` : err.message, "error");
    renderStateBox(container, {
      title: err.status === 404 ? "Developer not found" : "Could not load profile",
      description:
        err.status === 404
          ? `No GitHub user exists with username "${cleaned}". Check the username and try again.`
          : err.message || "GitHub API request failed.",
      isError: true,
    });
  }
}

export function initUsersView(opts = {}) {
  callbacks = opts;
  if (initialized) return;
  initialized = true;

  const form = document.getElementById("user-search-form");
  const input = document.getElementById("user-search-input");
  const exactBtn = document.getElementById("user-lookup-exact-btn");

  if (form) {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      searchDevelopers(input ? input.value : "");
    });
  }

  if (exactBtn) {
    exactBtn.addEventListener("click", () => {
      loadDeveloperProfile(input ? input.value : "");
    });
  }

  document.querySelectorAll("[data-dev-username]").forEach((btn) => {
    btn.addEventListener("click", () => {
      loadDeveloperProfile(btn.dataset.devUsername);
    });
  });

  // Initial helpful empty prompt or preload popular devs cleanly when visited
}

export async function ensureInitialDevelopers() {
  const grid = document.getElementById("users-results-grid");
  if (!grid || grid.children.length > 0) return;
  await searchDevelopers("followers:>25000", { recordHistory: false });
  const meta = document.getElementById("users-results-meta");
  if (meta) meta.textContent = "Popular open-source developers on GitHub";
}
