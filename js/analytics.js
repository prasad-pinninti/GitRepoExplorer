/* ==========================================================================
   analytics.js — Developer Analytics with native HTML5 Canvas visualizations
   ========================================================================== */

import {
  getUser,
  getUserRepos,
  formatNumber,
  formatDate,
  getLanguageColor,
  drawRoundedRect,
  FALLBACK_AVATAR,
  sanitizeUrl,
  ICONS,
  createEl,
} from "./api.js";
import { addHistoryEntry } from "./history.js";
import { showToast, renderStateBox } from "./theme.js";

let initialized = false;
let currentAnalytics = null; // { profile, repos }
let callbacks = {};

function getCssVar(name, fallback) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function drawLanguageDonut(canvas, langEntries) {
  const size = 230;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = size * dpr;
  canvas.height = size * dpr;
  canvas.style.width = `${size}px`;
  canvas.style.height = `${size}px`;

  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  const cx = size / 2;
  const cy = size / 2;
  const radius = 84;
  const thickness = 26;
  const total = langEntries.reduce((s, [, count]) => s + count, 0) || 1;
  const textPrimary = getCssVar("--text-primary", "#f1f5f9");
  const textMuted = getCssVar("--text-muted", "#6c7c93");

  let startAngle = -Math.PI / 2;
  langEntries.forEach(([lang, count]) => {
    const slice = (count / total) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, startAngle, startAngle + slice);
    ctx.strokeStyle = getLanguageColor(lang);
    ctx.lineWidth = thickness;
    ctx.lineCap = "butt";
    ctx.stroke();
    startAngle += slice;
  });

  // Center text
  ctx.textAlign = "center";
  ctx.fillStyle = textPrimary;
  ctx.font = "700 22px JetBrains Mono, monospace";
  ctx.fillText(String(langEntries.length), cx, cy - 2);
  ctx.fillStyle = textMuted;
  ctx.font = "500 11px Inter, sans-serif";
  ctx.fillText("languages", cx, cy + 16);
}

function drawPopularReposBarChart(canvas, topRepos) {
  const rect = canvas.parentElement.getBoundingClientRect();
  const width = Math.max(300, Math.floor(rect.width || 460));
  const rowH = 38;
  const pad = { top: 14, right: 56, bottom: 14, left: 130 };
  const height = Math.max(200, pad.top + pad.bottom + topRepos.length * rowH);
  const dpr = window.devicePixelRatio || 1;

  canvas.width = width * dpr;
  canvas.height = height * dpr;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;

  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  const maxStars = Math.max(...topRepos.map((r) => r.stargazers_count || 0), 1);
  const plotW = Math.max(80, width - pad.left - pad.right);
  const textPrimary = getCssVar("--text-primary", "#f1f5f9");
  const textSecondary = getCssVar("--text-secondary", "#a1b0c4");
  const trackColor = getCssVar("--bg-hover", "#1b2840");

  topRepos.forEach((repo, i) => {
    const y = pad.top + i * rowH;
    const barH = 18;
    const barY = y + (rowH - barH) / 2;
    const label = repo.name.length > 16 ? `${repo.name.slice(0, 15)}…` : repo.name;
    const barW = Math.max(4, ((repo.stargazers_count || 0) / maxStars) * plotW);

    // Repo name
    ctx.font = "500 12px Inter, sans-serif";
    ctx.fillStyle = textSecondary;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText(label, pad.left - 10, barY + barH / 2);

    // Track
    ctx.fillStyle = trackColor;
    drawRoundedRect(ctx, pad.left, barY, plotW, barH, 6);
    ctx.fill();

    // Bar
    ctx.fillStyle = getLanguageColor(repo.language);
    drawRoundedRect(ctx, pad.left, barY, barW, barH, 6);
    ctx.fill();

    // Star count
    ctx.font = "600 11px JetBrains Mono, monospace";
    ctx.fillStyle = textPrimary;
    ctx.textAlign = "left";
    ctx.fillText(formatNumber(repo.stargazers_count), pad.left + plotW + 8, barY + barH / 2);
  });
}

function drawActivityChart(canvas, repos) {
  const rect = canvas.parentElement.getBoundingClientRect();
  const width = Math.max(320, Math.floor(rect.width || 720));
  const height = 240;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;

  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  // Build 12 monthly buckets ending current month
  const now = new Date();
  const buckets = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const label = d.toLocaleDateString(undefined, { month: "short" });
    buckets.push({ key, label, count: 0 });
  }

  const bucketMap = new Map(buckets.map((b) => [b.key, b]));
  repos.forEach((r) => {
    const dt = new Date(r.pushed_at || r.updated_at);
    if (Number.isNaN(dt.getTime())) return;
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
    if (bucketMap.has(key)) bucketMap.get(key).count++;
  });

  const maxCount = Math.max(...buckets.map((b) => b.count), 1);
  const pad = { top: 26, right: 20, bottom: 34, left: 32 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const textMuted = getCssVar("--text-muted", "#6c7c93");
  const textPrimary = getCssVar("--text-primary", "#f1f5f9");
  const gridColor = getCssVar("--border-subtle", "rgba(148,163,184,0.16)");

  // Horizontal grid
  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = pad.top + (plotH * i) / 4;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(width - pad.right, y);
    ctx.stroke();
  }

  const step = plotW / buckets.length;
  const barW = Math.min(34, step * 0.56);

  const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
  grad.addColorStop(0, "#38bdf8");
  grad.addColorStop(1, "#818cf8");

  buckets.forEach((b, i) => {
    const cx = pad.left + i * step + step / 2;
    const h = b.count > 0 ? Math.max(6, (b.count / maxCount) * plotH) : 2;
    ctx.fillStyle = b.count > 0 ? grad : gridColor;
    drawRoundedRect(ctx, cx - barW / 2, pad.top + plotH - h, barW, h, [5, 5, 0, 0]);
    ctx.fill();

    if (b.count > 0) {
      ctx.font = "600 10px JetBrains Mono, monospace";
      ctx.fillStyle = textPrimary;
      ctx.textAlign = "center";
      ctx.fillText(String(b.count), cx, pad.top + plotH - h - 7);
    }

    ctx.font = "500 11px Inter, sans-serif";
    ctx.fillStyle = textMuted;
    ctx.textAlign = "center";
    ctx.fillText(b.label, cx, height - 14);
  });
}

function renderAnalyticsDashboard() {
  const container = document.getElementById("analytics-container");
  if (!container || !currentAnalytics) return;

  const { profile, repos } = currentAnalytics;
  const totalStars = repos.reduce((s, r) => s + (r.stargazers_count || 0), 0);
  const totalForks = repos.reduce((s, r) => s + (r.forks_count || 0), 0);

  // Language distribution across repositories
  const langCounts = {};
  repos.forEach((r) => {
    if (r.language) {
      langCounts[r.language] = (langCounts[r.language] || 0) + 1;
    }
  });
  const langEntries = Object.entries(langCounts).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const totalLangRepos = langEntries.reduce((s, [, c]) => s + c, 0) || 1;

  // Most popular repos
  const topRepos = [...repos].sort((a, b) => (b.stargazers_count || 0) - (a.stargazers_count || 0)).slice(0, 6);

  // Account age in years
  const joinedYears = profile.created_at
    ? Math.max(0.1, (Date.now() - new Date(profile.created_at).getTime()) / (365.25 * 24 * 3600 * 1000)).toFixed(1)
    : "—";

  const headerCard = createEl("div", { className: "profile-panel profile-with-banner" }, [
    createEl("div", { className: "profile-banner", attrs: { "aria-hidden": "true" } }),
    createEl("div", { className: "profile-inner" }, [
      createEl("div", { className: "profile-header" }, [
        createEl("img", {
          className: "profile-avatar profile-avatar-ring",
          src: profile.avatar_url || FALLBACK_AVATAR,
          alt: profile.login,
          attrs: { width: 84, height: 84 },
        }),
        createEl("div", { className: "profile-info" }, [
          createEl("div", { className: "profile-name-row" }, [
            createEl("h2", { className: "profile-name", text: `${profile.name || profile.login}` }),
            createEl(
              "a",
              {
                className: "btn btn-secondary btn-xs",
                href: sanitizeUrl(profile.html_url, "https://github.com"),
                target: "_blank",
                rel: "noopener noreferrer",
              },
              ["GitHub Profile", ICONS.external(12)]
            ),
          ]),
          createEl("div", { className: "profile-login", text: `@${profile.login} • Joined ${formatDate(profile.created_at)} (${joinedYears} yrs)` }),
          profile.bio ? createEl("p", { className: "profile-bio", text: profile.bio }) : null,
        ]),
      ]),
      createEl("div", { className: "stats-grid", attrs: { style: "margin-bottom:0;margin-top:16px" } }, [
        createEl("div", { className: "stat-card" }, [
          createEl("div", { className: "stat-label", text: "Total Public Repos" }),
          createEl("div", { className: "stat-value", text: formatNumber(profile.public_repos) }),
          createEl("div", { className: "stat-meta", text: `Analyzed latest ${repos.length}` }),
        ]),
        createEl("div", { className: "stat-card" }, [
          createEl("div", { className: "stat-label", text: "Followers / Following" }),
          createEl("div", { className: "stat-value", text: `${formatNumber(profile.followers)} / ${formatNumber(profile.following)}` }),
          createEl("div", { className: "stat-meta", text: "Community reach" }),
        ]),
        createEl("div", { className: "stat-card" }, [
          createEl("div", { className: "stat-label", text: "Stars Across Sample" }),
          createEl("div", { className: "stat-value", text: formatNumber(totalStars) }),
          createEl("div", { className: "stat-meta", text: `${formatNumber(totalForks)} forks combined` }),
        ]),
        createEl("div", { className: "stat-card" }, [
          createEl("div", { className: "stat-label", text: "Top Language" }),
          createEl("div", { className: "stat-value", text: langEntries[0] ? langEntries[0][0] : "—" }),
          createEl("div", { className: "stat-meta", text: langEntries[0] ? `${((langEntries[0][1] / totalLangRepos) * 100).toFixed(0)}% of repos` : "N/A" }),
        ]),
      ]),
    ]),
  ]);

  // Charts
  const donutCanvas = document.createElement("canvas");
  const barCanvas = document.createElement("canvas");
  const activityCanvas = document.createElement("canvas");

  const donutCard = createEl("div", { className: "chart-card" }, [
    createEl("div", {}, [
      createEl("h3", { className: "chart-title", text: "Language Distribution" }),
      createEl("p", { className: "chart-subtitle", text: "Primary languages across analyzed repositories" }),
    ]),
    langEntries.length
      ? createEl("div", { className: "donut-layout" }, [
          donutCanvas,
          createEl(
            "div",
            { className: "lang-legend", attrs: { style: "flex-direction:column;gap:8px" } },
            langEntries.map(([lang, count]) =>
              createEl("span", { className: "lang-legend-item" }, [
                createEl("span", { className: "lang-dot", attrs: { style: `background:${getLanguageColor(lang)}` } }),
                createEl("span", { text: lang }),
                createEl("span", { className: "lang-legend-pct", text: `${count} (${((count / totalLangRepos) * 100).toFixed(0)}%)` }),
              ])
            )
          ),
        ])
      : createEl("p", { className: "state-desc", text: "No language statistics available." }),
  ]);

  const popularCard = createEl("div", { className: "chart-card" }, [
    createEl("div", {}, [
      createEl("h3", { className: "chart-title", text: "Most Popular Repositories" }),
      createEl("p", { className: "chart-subtitle", text: "Top starred public repositories in sample" }),
    ]),
    topRepos.length
      ? createEl("div", { className: "canvas-wrap" }, [barCanvas])
      : createEl("p", { className: "state-desc", text: "No repositories to display." }),
  ]);

  const activityCard = createEl("div", { className: "chart-card chart-card-full" }, [
    createEl("div", {}, [
      createEl("h3", { className: "chart-title", text: "Repository Activity (Last 12 Months)" }),
      createEl("p", { className: "chart-subtitle", text: "Number of analyzed repositories most recently pushed in each month" }),
    ]),
    createEl("div", { className: "canvas-wrap" }, [activityCanvas]),
  ]);

  const chartsGrid = createEl("div", { className: "charts-grid" }, [donutCard, popularCard, activityCard]);

  // Quick interactive list of top repos
  const topListCard = topRepos.length
    ? createEl("div", { className: "dashboard-section" }, [
        createEl("h3", { className: "section-title", text: "Inspect Top Repositories", attrs: { style: "margin-bottom:12px" } }),
        createEl(
          "div",
          { className: "repo-grid" },
          topRepos.map((repo) =>
            callbacks.createRepoCard ? callbacks.createRepoCard({ ...repo, owner: repo.owner || { login: profile.login, avatar_url: profile.avatar_url } }) : null
          )
        ),
      ])
    : null;

  container.replaceChildren(headerCard, chartsGrid, topListCard || "");

  requestAnimationFrame(() => {
    if (langEntries.length) drawLanguageDonut(donutCanvas, langEntries);
    if (topRepos.length) drawPopularReposBarChart(barCanvas, topRepos);
    drawActivityChart(activityCanvas, repos);
  });
}

export async function analyzeDeveloper(username, { recordHistory = true } = {}) {
  const cleaned = (username || "").trim().replace(/^@/, "");
  const container = document.getElementById("analytics-container");
  const input = document.getElementById("analytics-username-input");
  if (!container) return;

  if (!cleaned) {
    showToast("Please enter a GitHub username", "warning");
    return;
  }

  if (input) input.value = cleaned;

  container.replaceChildren(
    createEl("div", { className: "state-box" }, [
      createEl("div", { className: "skeleton sk-line-lg" }),
      createEl("p", { className: "state-desc", text: `Analyzing repositories and metrics for @${cleaned}...` }),
    ])
  );

  if (recordHistory) {
    addHistoryEntry({ query: cleaned, type: "analytics" });
  }

  try {
    const [profile, repos] = await Promise.all([
      getUser(cleaned),
      getUserRepos(cleaned, { sort: "updated", perPage: 100 }),
    ]);

    currentAnalytics = {
      profile,
      repos: Array.isArray(repos) ? repos : [],
    };
    renderAnalyticsDashboard();
  } catch (err) {
    currentAnalytics = null;
    showToast(err.status === 404 ? `User "@${cleaned}" not found` : err.message, "error");
    renderStateBox(container, {
      title: err.status === 404 ? "Developer not found" : "Analytics failed",
      description: err.status === 404 ? `No GitHub user exists with username "${cleaned}".` : err.message,
      isError: true,
    });
  }
}

export function initAnalyticsModule(opts = {}) {
  callbacks = opts;
  if (initialized) return;
  initialized = true;

  const form = document.getElementById("analytics-form");
  const input = document.getElementById("analytics-username-input");

  if (form) {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      analyzeDeveloper(input ? input.value : "");
    });
  }

  document.querySelectorAll("[data-analyze-user]").forEach((btn) => {
    btn.addEventListener("click", () => analyzeDeveloper(btn.dataset.analyzeUser));
  });

  window.addEventListener("gitscope:themechange", () => {
    if (currentAnalytics) renderAnalyticsDashboard();
  });

  window.addEventListener("gitscope:viewchange", (e) => {
    if (e.detail?.view === "analytics" && currentAnalytics) {
      requestAnimationFrame(() => renderAnalyticsDashboard());
    }
  });

  const container = document.getElementById("analytics-container");
  if (container && !currentAnalytics) {
    renderStateBox(container, {
      title: "Ready to analyze a developer",
      description: "Enter any GitHub username above or choose a sample profile to visualize language distribution, popular repos, and activity.",
    });
  }
}

export function ensureInitialAnalytics() {
  if (!currentAnalytics) {
    analyzeDeveloper("sindresorhus", { recordHistory: false });
  }
}
