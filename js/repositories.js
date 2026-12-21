/* ==========================================================================
   repositories.js — Minimal repository cards & full Project Details page
   ========================================================================== */

import {
  getRepository,
  getContributors,
  getCommits,
  getLanguages,
  getReadme,
  getReleases,
  getIssues,
  getLanguageColor,
  formatNumber,
  formatDate,
  timeAgo,
  sanitizeUrl,
  FALLBACK_AVATAR,
  decodeBase64Utf8,
  createEl,
  ICONS,
  renderSafeMarkdown,
  extractReadmeSection,
} from "./api.js";
import { isBookmarked, toggleBookmark } from "./bookmarks.js";
import { showToast, renderStateBox } from "./theme.js";

function formatRepoSize(sizeKb) {
  const kb = Number(sizeKb) || 0;
  if (kb >= 1024 * 1024) return `${(kb / (1024 * 1024)).toFixed(2)} GB`;
  if (kb >= 1024) return `${(kb / 1024).toFixed(1)} MB`;
  return `${kb.toLocaleString()} KB`;
}

export function syncCardBookmarkButtons(fullName, saved) {
  if (!fullName) return;
  const target = fullName.toLowerCase();
  document.querySelectorAll("[data-save-repo]").forEach((btn) => {
    if ((btn.getAttribute("data-save-repo") || "").toLowerCase() !== target) return;
    btn.classList.toggle("is-saved", saved);
    btn.title = saved ? "Remove from saved projects" : "Save project";
    btn.setAttribute("aria-label", saved ? "Remove from saved projects" : "Save project");
    btn.setAttribute("aria-pressed", saved ? "true" : "false");
    btn.replaceChildren(ICONS.bookmark(saved, 14), saved ? "Saved" : "Save");
  });
}

export function createRepoCard(repo, { onOpenDetails, onBookmarkToggle } = {}) {
  const fullName = repo.full_name || `${repo.owner?.login || ""}/${repo.name || ""}`;
  const langColor = getLanguageColor(repo.language);
  const saved = isBookmarked(fullName);

  const openHandler = () => {
    if (typeof onOpenDetails === "function") onOpenDetails(repo);
  };

  const saveBtn = createEl(
    "button",
    {
      type: "button",
      className: `card-save-btn${saved ? " is-saved" : ""}`,
      title: saved ? "Remove from saved projects" : "Save project",
      attrs: {
        "aria-label": saved ? "Remove from saved projects" : "Save project",
        "aria-pressed": saved ? "true" : "false",
        "data-save-repo": fullName,
      },
      onClick: (e) => {
        e.stopPropagation();
        const nowSaved = toggleBookmark(repo);
        syncCardBookmarkButtons(fullName, nowSaved);
        if (typeof onBookmarkToggle === "function") onBookmarkToggle(repo, nowSaved);
      },
    },
    [ICONS.bookmark(saved, 14), saved ? "Saved" : "Save"]
  );

  return createEl("article", { className: "repo-card" }, [
    createEl("div", { className: "repo-card-header" }, [
      createEl("img", {
        className: "repo-avatar",
        src: repo.owner?.avatar_url || FALLBACK_AVATAR,
        alt: `${repo.owner?.login || "Owner"} avatar`,
        attrs: { width: 34, height: 34, loading: "lazy" },
      }),
      createEl("div", { className: "repo-heading" }, [
        createEl("button", {
          type: "button",
          className: "repo-name-link",
          text: repo.name || fullName,
          title: fullName,
          onClick: openHandler,
        }),
        createEl("span", { className: "repo-owner", text: repo.owner?.login || "" }),
      ]),
      saveBtn,
    ]),

    createEl("p", {
      className: "repo-desc",
      text: repo.description || "No description provided for this repository.",
    }),

    createEl("div", { className: "repo-meta" }, [
      repo.language
        ? createEl("span", { className: "meta-item" }, [
            createEl("span", { className: "lang-dot", attrs: { style: `background:${langColor}` } }),
            repo.language,
          ])
        : null,
      createEl("span", { className: "meta-item meta-star", title: "Stars" }, [
        ICONS.star(true, 13),
        formatNumber(repo.stargazers_count),
      ]),
      createEl("span", { className: "meta-item", title: "Forks" }, [
        ICONS.fork(13),
        formatNumber(repo.forks_count),
      ]),
    ]),

    createEl("div", { className: "repo-card-footer" }, [
      createEl("span", { text: `Updated ${timeAgo(repo.updated_at || repo.pushed_at)}` }),
      createEl("button", {
        type: "button",
        className: "view-details-link",
        text: "View Details →",
        onClick: openHandler,
      }),
    ]),
  ]);
}

function buildLanguagesSection(languagesObj) {
  const entries = Object.entries(languagesObj || {}).sort((a, b) => b[1] - a[1]);
  if (!entries.length) {
    return createEl("div", { className: "content-card" }, [
      createEl("h2", { className: "content-card-title", text: "Languages" }),
      createEl("p", { className: "state-desc", text: "No programming language data reported for this repository." }),
    ]);
  }

  const total = entries.reduce((sum, [, bytes]) => sum + bytes, 0) || 1;
  const bar = createEl(
    "div",
    { className: "lang-bar lang-bar-lg" },
    entries.map(([lang, bytes]) => {
      const pct = (bytes / total) * 100;
      return createEl("div", {
        className: "lang-segment",
        title: `${lang}: ${pct.toFixed(1)}%`,
        attrs: { style: `width:${Math.max(pct, 0.7)}%;background:${getLanguageColor(lang)}` },
      });
    })
  );

  const list = createEl(
    "div",
    { className: "lang-grid" },
    entries.map(([lang, bytes]) => {
      const pct = ((bytes / total) * 100).toFixed(1);
      return createEl("div", { className: "lang-chip" }, [
        createEl("span", { className: "lang-row-left" }, [
          createEl("span", { className: "lang-dot", attrs: { style: `background:${getLanguageColor(lang)}` } }),
          lang,
        ]),
        createEl("span", { className: "lang-row-pct", text: `${pct}%` }),
      ]);
    })
  );

  return createEl("section", { className: "content-card" }, [
    createEl("h2", { className: "content-card-title", text: "Programming Languages" }),
    bar,
    list,
  ]);
}

function buildReadmePanel(rawMarkdown, ctx) {
  const panel = createEl("div", { className: "details-stack" });
  if (!rawMarkdown) {
    panel.appendChild(
      createEl("div", { className: "content-card" }, [
        createEl("h3", { className: "content-card-title", text: "README" }),
        createEl("p", {
          className: "state-desc",
          text: "No README file was found for this repository.",
        }),
      ])
    );
    return panel;
  }

  const sections = [
    { title: "Key Features", keys: ["features", "key features", "highlights", "what it does"] },
    { title: "Installation", keys: ["installation", "install", "getting started", "quick start", "setup", "how to run"] },
    { title: "Usage", keys: ["usage", "how to use", "examples", "example"] },
    { title: "Dependencies", keys: ["dependencies", "prerequisites", "requirements", "built with", "tech stack"] },
  ];

  const foundHighlights = [];
  sections.forEach((sec) => {
    const md = extractReadmeSection(rawMarkdown, sec.keys);
    if (md && md.length >= 12) {
      foundHighlights.push({ title: sec.title, md });
    }
  });

  if (foundHighlights.length) {
    panel.appendChild(
      createEl(
        "div",
        { className: "readme-highlights-grid" },
        foundHighlights.slice(0, 4).map((item) =>
          createEl("div", { className: "content-card highlight-card" }, [
            createEl("h3", { className: "content-card-title", text: item.title }),
            renderSafeMarkdown(item.md, ctx),
          ])
        )
      )
    );
  }

  panel.appendChild(
    createEl("div", { className: "content-card" }, [
      createEl("h3", { className: "content-card-title", text: "Full README Documentation" }),
      renderSafeMarkdown(rawMarkdown, ctx),
    ])
  );

  return panel;
}

function buildContributorsPanel(contributors, failed) {
  if (failed || !Array.isArray(contributors) || !contributors.length) {
    return createEl("div", { className: "content-card" }, [
      createEl("h3", { className: "content-card-title", text: "Contributors" }),
      createEl("p", {
        className: "state-desc",
        text: failed
          ? "Contributors could not be loaded for this repository."
          : "No public contributors are listed for this repository yet.",
      }),
    ]);
  }

  return createEl("div", { className: "content-card" }, [
    createEl("h3", { className: "content-card-title", text: `Contributors (${contributors.length})` }),
    createEl(
      "div",
      { className: "contributors-cards-grid" },
      contributors.map((c) =>
        createEl(
          "a",
          {
            className: "contributor-tile",
            href: sanitizeUrl(c.html_url, "https://github.com"),
            target: "_blank",
            rel: "noopener noreferrer",
          },
          [
            createEl("img", {
              className: "contributor-tile-avatar",
              src: c.avatar_url || FALLBACK_AVATAR,
              alt: `${c.login || "Contributor"} avatar`,
              attrs: { width: 42, height: 42, loading: "lazy" },
            }),
            createEl("div", { className: "contributor-tile-info" }, [
              createEl("span", { className: "contrib-name", text: c.login || "contributor" }),
              createEl("span", { className: "contrib-count", text: `${formatNumber(c.contributions)} commits` }),
            ]),
          ]
        )
      )
    ),
  ]);
}

function buildCommitsPanel(commits, repoUrl, failed) {
  if (failed || !Array.isArray(commits) || !commits.length) {
    return createEl("div", { className: "content-card" }, [
      createEl("h3", { className: "content-card-title", text: "Recent Commits" }),
      createEl("p", {
        className: "state-desc",
        text: failed ? "Recent commits could not be loaded." : "No commits found in this repository.",
      }),
    ]);
  }

  return createEl("div", { className: "content-card" }, [
    createEl("h3", { className: "content-card-title", text: `Recent Commits (${commits.length})` }),
    createEl(
      "div",
      { className: "details-list" },
      commits.map((c) => {
        const message = (c.commit?.message || "Update repository").split("\n")[0];
        const author = c.commit?.author?.name || c.author?.login || "Unknown";
        const date = c.commit?.author?.date;
        return createEl("div", { className: "list-row-card" }, [
          createEl("div", { className: "list-row-main" }, [
            createEl("a", {
              className: "commit-msg",
              href: sanitizeUrl(c.html_url, repoUrl),
              target: "_blank",
              rel: "noopener noreferrer",
              text: message,
            }),
            createEl("div", { className: "list-row-sub", text: `${author} · ${formatDate(date)} (${timeAgo(date)})` }),
          ]),
          createEl("a", {
            className: "sha-pill",
            href: sanitizeUrl(c.html_url, repoUrl),
            target: "_blank",
            rel: "noopener noreferrer",
            text: (c.sha || "").slice(0, 7),
          }),
        ]);
      })
    ),
  ]);
}

function buildReleasesPanel(releases, ctx, failed) {
  if (failed || !Array.isArray(releases) || !releases.length) {
    return createEl("div", { className: "content-card" }, [
      createEl("h3", { className: "content-card-title", text: "Releases" }),
      createEl("p", {
        className: "state-desc",
        text: failed
          ? "Releases could not be loaded for this repository."
          : "This repository has not published any releases yet.",
      }),
    ]);
  }

  const latest = releases[0];
  const rest = releases.slice(1);

  const children = [
    createEl("div", { className: "content-card release-latest" }, [
      createEl("div", { className: "release-header" }, [
        createEl("div", {}, [
          createEl("span", { className: "release-badge", text: "Latest Release" }),
          createEl("h3", { className: "release-title", text: latest.name || latest.tag_name || "Release" }),
          createEl("div", {
            className: "list-row-sub",
            text: `Tag: ${latest.tag_name || "—"} · Published ${formatDate(latest.published_at || latest.created_at)} (${timeAgo(latest.published_at || latest.created_at)})`,
          }),
        ]),
        createEl(
          "a",
          {
            className: "btn btn-outline",
            href: sanitizeUrl(latest.html_url, "https://github.com"),
            target: "_blank",
            rel: "noopener noreferrer",
          },
          ["View Release", ICONS.external(13)]
        ),
      ]),
      latest.body
        ? renderSafeMarkdown(latest.body, ctx)
        : createEl("p", { className: "state-desc", text: "No release notes provided for this version." }),
    ]),
  ];

  if (rest.length) {
    children.push(
      createEl("div", { className: "content-card" }, [
        createEl("h3", { className: "content-card-title", text: "Previous Releases" }),
        createEl(
          "div",
          { className: "details-list" },
          rest.map((rel) =>
            createEl("div", { className: "list-row-card" }, [
              createEl("div", { className: "list-row-main" }, [
                createEl("a", {
                  className: "commit-msg",
                  href: sanitizeUrl(rel.html_url, "https://github.com"),
                  target: "_blank",
                  rel: "noopener noreferrer",
                  text: rel.name || rel.tag_name || "Release",
                }),
                createEl("div", {
                  className: "list-row-sub",
                  text: `${rel.tag_name || ""} · ${formatDate(rel.published_at || rel.created_at)}`,
                }),
              ]),
              rel.prerelease ? createEl("span", { className: "type-pill type-pr", text: "Pre-release" }) : null,
            ])
          )
        ),
      ])
    );
  }

  return createEl("div", { className: "details-stack" }, children);
}

function buildIssuesPanel(issuesRaw, failed) {
  if (failed || !Array.isArray(issuesRaw) || !issuesRaw.length) {
    return createEl("div", { className: "content-card" }, [
      createEl("h3", { className: "content-card-title", text: "Issues & Pull Requests" }),
      createEl("p", {
        className: "state-desc",
        text: failed
          ? "Open issues could not be loaded."
          : "No open issues or pull requests found in this repository.",
      }),
    ]);
  }

  const pureIssues = issuesRaw.filter((item) => !item.pull_request);
  const pullRequests = issuesRaw.filter((item) => Boolean(item.pull_request));

  const renderRows = (items, isPr) =>
    createEl(
      "div",
      { className: "details-list" },
      items.map((item) =>
        createEl("div", { className: "list-row-card" }, [
          createEl("div", { className: "list-row-main" }, [
            createEl("a", {
              className: "commit-msg",
              href: sanitizeUrl(item.html_url, "https://github.com"),
              target: "_blank",
              rel: "noopener noreferrer",
              text: `#${item.number} ${item.title}`,
            }),
            createEl("div", {
              className: "list-row-sub",
              text: `Opened by ${item.user?.login || "unknown"} · updated ${timeAgo(item.updated_at)} · ${item.comments || 0} comments`,
            }),
          ]),
          createEl("span", {
            className: `type-pill ${isPr ? "type-pr" : "type-issue"}`,
            text: isPr ? "PR" : "Issue",
          }),
        ])
      )
    );

  const cards = [];
  if (pureIssues.length) {
    cards.push(
      createEl("div", { className: "content-card" }, [
        createEl("h3", { className: "content-card-title", text: `Open Issues (${pureIssues.length} recently updated)` }),
        renderRows(pureIssues, false),
      ])
    );
  }
  if (pullRequests.length) {
    cards.push(
      createEl("div", { className: "content-card" }, [
        createEl("h3", { className: "content-card-title", text: `Open Pull Requests (${pullRequests.length} recently updated)` }),
        renderRows(pullRequests, true),
      ])
    );
  }

  return createEl("div", { className: "details-stack" }, cards);
}

function renderDetailsSkeleton(container, fullName) {
  container.replaceChildren(
    createEl("div", { className: "details-hero" }, [
      createEl("div", { className: "sk-row" }, [
        createEl("div", { className: "skeleton", attrs: { style: "width:54px;height:54px;border-radius:12px" } }),
        createEl("div", { className: "sk-col" }, [
          createEl("div", { className: "skeleton sk-line-lg" }),
          createEl("div", { className: "skeleton sk-line-sm" }),
        ]),
      ]),
      createEl("div", { className: "skeleton sk-line-full", attrs: { style: "margin-top:16px" } }),
      createEl("p", {
        className: "state-desc",
        attrs: { style: "margin-top:12px" },
        text: `Analyzing ${fullName} — fetching languages, README, contributors, commits, releases, and issues...`,
      }),
    ])
  );
}

export async function renderProjectDetailsPage(owner, repoName) {
  const container = document.getElementById("project-details-container");
  if (!container) return;

  const fullName = `${owner}/${repoName}`;
  renderDetailsSkeleton(container, fullName);

  try {
    const repo = await getRepository(owner, repoName);

    const [readmeRes, langsRes, contribRes, commitsRes, releasesRes, issuesRes] = await Promise.allSettled([
      getReadme(owner, repoName),
      getLanguages(owner, repoName),
      getContributors(owner, repoName, 12),
      getCommits(owner, repoName, 12),
      getReleases(owner, repoName, 6),
      getIssues(owner, repoName, 15),
    ]);

    const rawMarkdown =
      readmeRes.status === "fulfilled" && readmeRes.value?.content
        ? decodeBase64Utf8(readmeRes.value.content)
        : "";

    const ctx = { owner, repo: repoName, branch: repo.default_branch || "HEAD" };

    const homepageRaw = (repo.homepage || "").trim();
    const liveDemoUrl = homepageRaw
      ? /^https?:\/\//i.test(homepageRaw)
        ? sanitizeUrl(homepageRaw)
        : sanitizeUrl(`https://${homepageRaw}`)
      : "";

    const savedInitial = isBookmarked(repo.full_name);
    const saveBtn = createEl(
      "button",
      {
        type: "button",
        className: `btn ${savedInitial ? "btn-saved" : "btn-outline"}`,
        onClick: () => {
          const nowSaved = toggleBookmark(repo);
          syncCardBookmarkButtons(repo.full_name, nowSaved);
          saveBtn.className = `btn ${nowSaved ? "btn-saved" : "btn-outline"}`;
          saveBtn.replaceChildren(ICONS.bookmark(nowSaved, 15), nowSaved ? "Saved" : "Save");
        },
      },
      [ICONS.bookmark(savedInitial, 15), savedInitial ? "Saved" : "Save"]
    );

    const visibilityLabel = repo.private ? "Private" : "Public";

    // Top Hero Header
    const hero = createEl("div", { className: "details-hero" }, [
      createEl("div", { className: "details-hero-top" }, [
        createEl("div", { className: "details-title-group" }, [
          createEl("img", {
            className: "details-owner-avatar",
            src: repo.owner?.avatar_url || FALLBACK_AVATAR,
            alt: `${repo.owner?.login || owner} avatar`,
            attrs: { width: 54, height: 54 },
          }),
          createEl("div", {}, [
            createEl("div", { className: "details-owner-row" }, [
              createEl("a", {
                className: "details-owner-link",
                href: sanitizeUrl(repo.owner?.html_url, `https://github.com/${owner}`),
                target: "_blank",
                rel: "noopener noreferrer",
                text: repo.full_name || fullName,
              }),
              createEl("span", { className: "visibility-badge", text: visibilityLabel }),
            ]),
            createEl("h1", { className: "details-repo-title", text: repo.name || repoName }),
          ]),
        ]),

        createEl("div", { className: "details-actions" }, [
          createEl(
            "a",
            {
              className: "btn btn-primary",
              href: sanitizeUrl(repo.html_url, "https://github.com"),
              target: "_blank",
              rel: "noopener noreferrer",
            },
            ["View on GitHub", ICONS.external(13)]
          ),
          liveDemoUrl
            ? createEl(
                "a",
                {
                  className: "btn btn-outline",
                  href: liveDemoUrl,
                  target: "_blank",
                  rel: "noopener noreferrer",
                },
                [ICONS.link(14), "Live Demo"]
              )
            : null,
          saveBtn,
        ]),
      ]),

      createEl("p", {
        className: "details-desc",
        text: repo.description || "No description provided for this repository.",
      }),

      Array.isArray(repo.topics) && repo.topics.length
        ? createEl(
            "div",
            { className: "details-topics" },
            repo.topics.slice(0, 8).map((t) => createEl("span", { className: "topic-tag", text: t }))
          )
        : null,
    ]);

    // Clean Statistics Grid
    const statsGrid = createEl("div", { className: "repo-stats-grid" }, [
      createEl("div", { className: "repo-stat-box" }, [
        createEl("span", { className: "repo-stat-val meta-star", text: formatNumber(repo.stargazers_count) }),
        createEl("span", { className: "repo-stat-lbl", text: "Stars" }),
      ]),
      createEl("div", { className: "repo-stat-box" }, [
        createEl("span", { className: "repo-stat-val", text: formatNumber(repo.forks_count) }),
        createEl("span", { className: "repo-stat-lbl", text: "Forks" }),
      ]),
      createEl("div", { className: "repo-stat-box" }, [
        createEl("span", { className: "repo-stat-val", text: formatNumber(repo.watchers_count) }),
        createEl("span", { className: "repo-stat-lbl", text: "Watchers" }),
      ]),
      createEl("div", { className: "repo-stat-box" }, [
        createEl("span", { className: "repo-stat-val", text: formatNumber(repo.subscribers_count ?? repo.watchers_count) }),
        createEl("span", { className: "repo-stat-lbl", text: "Subscribers" }),
      ]),
      createEl("div", { className: "repo-stat-box" }, [
        createEl("span", { className: "repo-stat-val", text: formatNumber(repo.open_issues_count) }),
        createEl("span", { className: "repo-stat-lbl", text: "Open Issues" }),
      ]),
      createEl("div", { className: "repo-stat-box" }, [
        createEl("span", { className: "repo-stat-val", text: formatRepoSize(repo.size) }),
        createEl("span", { className: "repo-stat-lbl", text: "Repo Size" }),
      ]),
    ]);

    // Basic Repository Metadata Card
    const infoCard = createEl("div", { className: "content-card" }, [
      createEl("h2", { className: "content-card-title", text: "Repository Information" }),
      createEl("div", { className: "info-grid" }, [
        createEl("div", { className: "info-row" }, ["Full name", createEl("strong", { text: repo.full_name })]),
        createEl("div", { className: "info-row" }, ["Owner", createEl("strong", { text: repo.owner?.login || owner })]),
        createEl("div", { className: "info-row" }, ["Visibility", createEl("strong", { text: visibilityLabel })]),
        createEl("div", { className: "info-row" }, ["Default branch", createEl("strong", { text: repo.default_branch || "main" })]),
        createEl("div", { className: "info-row" }, ["License", createEl("strong", { text: repo.license?.spdx_id || "None" })]),
        createEl("div", { className: "info-row" }, ["Created", createEl("strong", { text: formatDate(repo.created_at) })]),
        createEl("div", { className: "info-row" }, ["Last updated", createEl("strong", { text: `${formatDate(repo.pushed_at || repo.updated_at)} (${timeAgo(repo.pushed_at || repo.updated_at)})` })]),
        liveDemoUrl
          ? createEl("div", { className: "info-row" }, [
              "Website",
              createEl("a", {
                href: liveDemoUrl,
                target: "_blank",
                rel: "noopener noreferrer",
                text: repo.homepage,
              }),
            ])
          : null,
      ]),
    ]);

    // Languages Section
    const languagesCard = buildLanguagesSection(langsRes.status === "fulfilled" ? langsRes.value : {});

    // Tabbed Content Panels
    const tabDefs = [
      {
        id: "readme",
        label: "README",
        panel: buildReadmePanel(rawMarkdown, ctx),
      },
      {
        id: "contributors",
        label: `Contributors${contribRes.status === "fulfilled" && Array.isArray(contribRes.value) ? ` (${contribRes.value.length})` : ""}`,
        panel: buildContributorsPanel(contribRes.value, contribRes.status === "rejected"),
      },
      {
        id: "commits",
        label: `Recent Commits${commitsRes.status === "fulfilled" && Array.isArray(commitsRes.value) ? ` (${commitsRes.value.length})` : ""}`,
        panel: buildCommitsPanel(commitsRes.value, repo.html_url, commitsRes.status === "rejected"),
      },
      {
        id: "releases",
        label: `Releases${releasesRes.status === "fulfilled" && Array.isArray(releasesRes.value) ? ` (${releasesRes.value.length})` : ""}`,
        panel: buildReleasesPanel(releasesRes.value, ctx, releasesRes.status === "rejected"),
      },
      {
        id: "issues",
        label: `Issues & PRs${issuesRes.status === "fulfilled" && Array.isArray(issuesRes.value) ? ` (${issuesRes.value.length})` : ""}`,
        panel: buildIssuesPanel(issuesRes.value, issuesRes.status === "rejected"),
      },
    ];

    const tabBar = createEl("div", { className: "details-tabs", attrs: { role: "tablist" } });
    const tabPanelsWrap = createEl("div", { className: "tab-panels-wrap" });

    tabDefs.forEach((def, idx) => {
      const btn = createEl("button", {
        type: "button",
        className: `details-tab-btn${idx === 0 ? " active" : ""}`,
        text: def.label,
        attrs: { role: "tab", "aria-selected": idx === 0 ? "true" : "false" },
        onClick: () => {
          tabBar.querySelectorAll(".details-tab-btn").forEach((b) => {
            b.classList.remove("active");
            b.setAttribute("aria-selected", "false");
          });
          btn.classList.add("active");
          btn.setAttribute("aria-selected", "true");
          tabPanelsWrap.querySelectorAll(".details-tab-panel").forEach((p) => {
            p.hidden = p.dataset.tabId !== def.id;
          });
        },
      });
      tabBar.appendChild(btn);

      const panelWrap = createEl("div", {
        className: "details-tab-panel",
        dataset: { tabId: def.id },
        attrs: idx === 0 ? {} : { hidden: "" },
      }, [def.panel]);
      tabPanelsWrap.appendChild(panelWrap);
    });

    const summaryGrid = createEl("div", { className: "details-summary-grid" }, [infoCard, languagesCard]);
    container.replaceChildren(hero, statsGrid, summaryGrid, tabBar, tabPanelsWrap);
  } catch (err) {
    let title = "Unable to load repository";
    let description = err.message || "Please check your internet connection and try again.";

    if (err.status === 404) {
      title = "Repository not found";
      description = `We couldn't find "${fullName}". It may be private, deleted, or the URL may be misspelled.`;
    } else if (err.isRateLimit) {
      title = "GitHub API rate limit reached";
      description = err.message;
    } else if (err.status === 403) {
      title = "Access denied";
      description = "This repository may be private or restricted by GitHub.";
    }

    showToast(title, "error");
    renderStateBox(container, {
      title,
      description,
      isError: true,
      actionLabel: "Retry",
      onAction: () => renderProjectDetailsPage(owner, repoName),
    });
  }
}
