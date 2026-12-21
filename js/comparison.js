/* ==========================================================================
   comparison.js — Side-by-side repository comparison dashboard + Canvas chart
   ========================================================================== */

import {
  getRepository,
  getContributorsCount,
  getLanguages,
  parseRepoFullName,
  formatNumber,
  formatDate,
  timeAgo,
  getLanguageColor,
  drawRoundedRect,
  FALLBACK_AVATAR,
  createEl,
} from "./api.js";
import { showToast, renderStateBox } from "./theme.js";

let initialized = false;
let slots = { a: null, b: null }; // each: { repo, contributorsCount, languages }
let onBadgeUpdate = null;

function getCssVar(name, fallback) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function updateBadge() {
  const count = (slots.a ? 1 : 0) + (slots.b ? 1 : 0);
  if (typeof onBadgeUpdate === "function") onBadgeUpdate(count);
}

function renderSlotPreview(slotKey) {
  const container = document.getElementById(`compare-picked-${slotKey}`);
  const input = document.getElementById(`compare-input-${slotKey}`);
  if (!container) return;

  const entry = slots[slotKey];
  if (!entry) {
    container.replaceChildren(createEl("span", { text: "No repository selected yet." }));
    return;
  }

  if (input) input.value = entry.repo.full_name;
  container.replaceChildren(
    createEl("div", { className: "repo-owner" }, [
      createEl("img", {
        className: "repo-avatar",
        src: entry.repo.owner?.avatar_url || "",
        alt: entry.repo.full_name,
        attrs: { width: 26, height: 26 },
      }),
      createEl("span", { text: `${entry.repo.full_name} • ★ ${formatNumber(entry.repo.stargazers_count)}` }),
    ])
  );
}

async function fetchSlotData(fullNameOrInput) {
  const parsed = parseRepoFullName(fullNameOrInput);
  if (!parsed) {
    throw new Error('Enter a valid repository as "owner/repo" (e.g. facebook/react).');
  }

  const repo = await getRepository(parsed.owner, parsed.repo);
  const [contribRes, langsRes] = await Promise.allSettled([
    getContributorsCount(parsed.owner, parsed.repo),
    getLanguages(parsed.owner, parsed.repo),
  ]);

  return {
    repo,
    contributorsCount: contribRes.status === "fulfilled" ? contribRes.value : 0,
    languages: langsRes.status === "fulfilled" ? langsRes.value : {},
  };
}

export async function loadComparisonSlot(slotKey, fullNameOrInput, { silent = false } = {}) {
  const container = document.getElementById(`compare-picked-${slotKey}`);
  if (container) container.textContent = "Loading repository...";

  try {
    slots[slotKey] = await fetchSlotData(fullNameOrInput);
    renderSlotPreview(slotKey);
    updateBadge();
    renderComparisonDashboard();
    if (!silent) showToast(`Loaded ${slots[slotKey].repo.full_name} into slot ${slotKey.toUpperCase()}`, "success");
  } catch (err) {
    slots[slotKey] = null;
    renderSlotPreview(slotKey);
    updateBadge();
    showToast(err.message || "Could not load repository for comparison", "error");
  }
}

export async function addRepoToCompare(repo) {
  if (!repo || !repo.full_name) return;
  const fullName = repo.full_name;
  // Avoid duplicating in both slots
  if (slots.a && slots.a.repo.full_name.toLowerCase() === fullName.toLowerCase()) {
    showToast(`${fullName} is already in Repository A`, "info");
    return;
  }
  if (slots.b && slots.b.repo.full_name.toLowerCase() === fullName.toLowerCase()) {
    showToast(`${fullName} is already in Repository B`, "info");
    return;
  }
  const targetSlot = !slots.a ? "a" : "b";
  await loadComparisonSlot(targetSlot, fullName);
}

function drawComparisonCanvas(canvas, dataA, dataB) {
  const rect = canvas.parentElement.getBoundingClientRect();
  const width = Math.max(320, Math.floor(rect.width || 640));
  const height = 260;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;

  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  const textPrimary = getCssVar("--text-primary", "#f1f5f9");
  const textMuted = getCssVar("--text-muted", "#6c7c93");
  const gridColor = getCssVar("--border-subtle", "rgba(148,163,184,0.16)");
  const colorA = "#38bdf8";
  const colorB = "#818cf8";

  const metrics = [
    { label: "Stars", a: dataA.repo.stargazers_count || 0, b: dataB.repo.stargazers_count || 0 },
    { label: "Forks", a: dataA.repo.forks_count || 0, b: dataB.repo.forks_count || 0 },
    { label: "Watchers", a: dataA.repo.subscribers_count ?? dataA.repo.watchers_count ?? 0, b: dataB.repo.subscribers_count ?? dataB.repo.watchers_count ?? 0 },
    { label: "Issues", a: dataA.repo.open_issues_count || 0, b: dataB.repo.open_issues_count || 0 },
    { label: "Contributors", a: dataA.contributorsCount || 0, b: dataB.contributorsCount || 0 },
  ];

  // Normalize each metric group to its local max so small metrics remain readable alongside stars
  const pad = { top: 44, right: 20, bottom: 42, left: 20 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  // Legend
  ctx.font = "500 12px Inter, sans-serif";
  ctx.fillStyle = colorA;
  ctx.fillRect(pad.left, 12, 12, 12);
  ctx.fillStyle = textPrimary;
  ctx.fillText(dataA.repo.full_name, pad.left + 18, 22);

  const legendBStart = Math.min(width - 180, pad.left + 210);
  ctx.fillStyle = colorB;
  ctx.fillRect(legendBStart, 12, 12, 12);
  ctx.fillStyle = textPrimary;
  ctx.fillText(dataB.repo.full_name, legendBStart + 18, 22);

  // Subtle horizontal grid lines
  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = pad.top + (plotH * i) / 4;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(width - pad.right, y);
    ctx.stroke();
  }

  const groupW = plotW / metrics.length;
  const barW = Math.min(34, groupW * 0.28);
  const gap = 6;

  metrics.forEach((m, idx) => {
    const maxVal = Math.max(m.a, m.b, 1);
    const centerX = pad.left + groupW * idx + groupW / 2;

    const hA = Math.max(3, (m.a / maxVal) * plotH);
    const hB = Math.max(3, (m.b / maxVal) * plotH);

    // Bar A
    ctx.fillStyle = colorA;
    drawRoundedRect(ctx, centerX - barW - gap / 2, pad.top + plotH - hA, barW, hA, [5, 5, 0, 0]);
    ctx.fill();

    // Bar B
    ctx.fillStyle = colorB;
    drawRoundedRect(ctx, centerX + gap / 2, pad.top + plotH - hB, barW, hB, [5, 5, 0, 0]);
    ctx.fill();

    // Value labels above bars
    ctx.font = "600 10px JetBrains Mono, monospace";
    ctx.textAlign = "center";
    ctx.fillStyle = textPrimary;
    ctx.fillText(formatNumber(m.a), centerX - barW / 2 - gap / 2, pad.top + plotH - hA - 6);
    ctx.fillText(formatNumber(m.b), centerX + barW / 2 + gap / 2, pad.top + plotH - hB - 6);

    // Metric label
    ctx.font = "500 11px Inter, sans-serif";
    ctx.fillStyle = textMuted;
    ctx.fillText(m.label, centerX, height - 16);
  });

  ctx.textAlign = "left";
}

function buildLangSummary(languagesObj) {
  const entries = Object.entries(languagesObj || {}).sort((a, b) => b[1] - a[1]).slice(0, 4);
  if (!entries.length) return createEl("span", { className: "state-desc", text: "No language data" });
  const total = entries.reduce((s, [, b]) => s + b, 0) || 1;
  return createEl(
    "div",
    { className: "lang-legend" },
    entries.map(([lang, bytes]) =>
      createEl("span", { className: "lang-legend-item" }, [
        createEl("span", { className: "lang-dot", attrs: { style: `background:${getLanguageColor(lang)}` } }),
        `${lang} ${((bytes / total) * 100).toFixed(0)}%`,
      ])
    )
  );
}

export function renderComparisonDashboard() {
  const container = document.getElementById("compare-dashboard");
  if (!container) return;

  if (!slots.a || !slots.b) {
    renderStateBox(container, {
      title: "Select two repositories to compare",
      description: 'Enter any two GitHub repositories (owner/repo), click a quick matchup above, or click the compare icon on any repository card.',
    });
    return;
  }

  const a = slots.a;
  const b = slots.b;
  const watchersA = a.repo.subscribers_count ?? a.repo.watchers_count ?? 0;
  const watchersB = b.repo.subscribers_count ?? b.repo.watchers_count ?? 0;

  const rows = [
    { label: "Stars", valA: formatNumber(a.repo.stargazers_count), valB: formatNumber(b.repo.stargazers_count), win: a.repo.stargazers_count > b.repo.stargazers_count ? "a" : b.repo.stargazers_count > a.repo.stargazers_count ? "b" : "" },
    { label: "Forks", valA: formatNumber(a.repo.forks_count), valB: formatNumber(b.repo.forks_count), win: a.repo.forks_count > b.repo.forks_count ? "a" : b.repo.forks_count > a.repo.forks_count ? "b" : "" },
    { label: "Watchers", valA: formatNumber(watchersA), valB: formatNumber(watchersB), win: watchersA > watchersB ? "a" : watchersB > watchersA ? "b" : "" },
    { label: "Open Issues & PRs", valA: formatNumber(a.repo.open_issues_count), valB: formatNumber(b.repo.open_issues_count), win: "" },
    { label: "Contributors", valA: a.contributorsCount ? formatNumber(a.contributorsCount) : "—", valB: b.contributorsCount ? formatNumber(b.contributorsCount) : "—", win: a.contributorsCount > b.contributorsCount ? "a" : b.contributorsCount > a.contributorsCount ? "b" : "" },
    { label: "Primary Language", valA: a.repo.language || "—", valB: b.repo.language || "—", win: "" },
    { label: "License", valA: a.repo.license?.spdx_id || "—", valB: b.repo.license?.spdx_id || "—", win: "" },
    { label: "Last Updated", valA: `${formatDate(a.repo.pushed_at || a.repo.updated_at)} (${timeAgo(a.repo.pushed_at || a.repo.updated_at)})`, valB: `${formatDate(b.repo.pushed_at || b.repo.updated_at)} (${timeAgo(b.repo.pushed_at || b.repo.updated_at)})`, win: new Date(a.repo.pushed_at || a.repo.updated_at) > new Date(b.repo.pushed_at || b.repo.updated_at) ? "a" : "b" },
    { label: "Created", valA: formatDate(a.repo.created_at), valB: formatDate(b.repo.created_at), win: "" },
  ];

  const tableCard = createEl("div", { className: "compare-table-card" }, [
    createEl("table", { className: "compare-table" }, [
      createEl("thead", {}, [
        createEl("tr", {}, [
          createEl("th", { text: "Metric" }),
          createEl("th", { text: a.repo.full_name }),
          createEl("th", { text: b.repo.full_name }),
        ]),
      ]),
      createEl(
        "tbody",
        {},
        rows.map((r) =>
          createEl("tr", {}, [
            createEl("td", { text: r.label }),
            createEl("td", { className: r.win === "a" ? "compare-win" : "", text: r.win === "a" ? `${r.valA} ✓` : r.valA }),
            createEl("td", { className: r.win === "b" ? "compare-win" : "", text: r.win === "b" ? `${r.valB} ✓` : r.valB }),
          ])
        )
      ),
    ]),
  ]);

  // Share bars card
  const ratioMetrics = [
    { label: "Stars", a: a.repo.stargazers_count || 0, b: b.repo.stargazers_count || 0 },
    { label: "Forks", a: a.repo.forks_count || 0, b: b.repo.forks_count || 0 },
    { label: "Watchers", a: watchersA, b: watchersB },
    { label: "Contributors", a: a.contributorsCount || 0, b: b.contributorsCount || 0 },
  ];

  const shareCard = createEl(
    "div",
    { className: "compare-table-card" },
    ratioMetrics.map((m) => {
      const total = m.a + m.b || 1;
      const pctA = ((m.a / total) * 100).toFixed(1);
      const pctB = ((m.b / total) * 100).toFixed(1);
      return createEl("div", { className: "compare-bar-wrap" }, [
        createEl("span", { className: "compare-bar-label", text: m.label }),
        createEl("span", { className: "compact-item-stat", text: `${pctA}%` }),
        createEl("div", { className: "compare-bar-track" }, [
          createEl("div", { className: "compare-bar-a", attrs: { style: `width:${pctA}%` }, title: `${a.repo.full_name}: ${formatNumber(m.a)}` }),
          createEl("div", { className: "compare-bar-b", attrs: { style: `width:${pctB}%` }, title: `${b.repo.full_name}: ${formatNumber(m.b)}` }),
        ]),
        createEl("span", { className: "compact-item-stat", text: `${pctB}%` }),
      ]);
    })
  );

  // Canvas chart card
  const canvas = document.createElement("canvas");
  const chartCard = createEl("div", { className: "chart-card" }, [
    createEl("div", {}, [
      createEl("h3", { className: "chart-title", text: "Relative Metric Comparison" }),
      createEl("p", { className: "chart-subtitle", text: "Each metric pair is normalized independently so smaller metrics stay clear alongside stars." }),
    ]),
    createEl("div", { className: "canvas-wrap" }, [canvas]),
  ]);

  // Language breakdown comparison
  const langsCard = createEl("div", { className: "two-col-section" }, [
    createEl("div", { className: "chart-card" }, [
      createEl("h3", { className: "chart-title", text: `${a.repo.name} Languages` }),
      buildLangSummary(a.languages),
    ]),
    createEl("div", { className: "chart-card" }, [
      createEl("h3", { className: "chart-title", text: `${b.repo.name} Languages` }),
      buildLangSummary(b.languages),
    ]),
  ]);

  const matchupBanner = createEl("div", { className: "matchup-banner" }, [
    createEl("div", { className: "matchup-side matchup-a" }, [
      createEl("img", {
        className: "repo-avatar",
        src: a.repo.owner?.avatar_url || FALLBACK_AVATAR,
        alt: a.repo.full_name,
        attrs: { width: 44, height: 44, style: "width:44px;height:44px" },
      }),
      createEl("div", { className: "compact-item-text" }, [
        createEl("div", { className: "matchup-name", text: a.repo.full_name }),
        createEl("div", { className: "compact-item-sub", text: a.repo.description || "No description" }),
      ]),
    ]),
    createEl("div", { className: "compare-vs matchup-vs-lg", text: "VS" }),
    createEl("div", { className: "matchup-side matchup-b" }, [
      createEl("img", {
        className: "repo-avatar",
        src: b.repo.owner?.avatar_url || FALLBACK_AVATAR,
        alt: b.repo.full_name,
        attrs: { width: 44, height: 44, style: "width:44px;height:44px" },
      }),
      createEl("div", { className: "compact-item-text" }, [
        createEl("div", { className: "matchup-name", text: b.repo.full_name }),
        createEl("div", { className: "compact-item-sub", text: b.repo.description || "No description" }),
      ]),
    ]),
  ]);

  container.replaceChildren(matchupBanner, chartCard, tableCard, shareCard, langsCard);

  requestAnimationFrame(() => drawComparisonCanvas(canvas, a, b));
}

export function initComparisonModule({ onBadgeChange } = {}) {
  onBadgeUpdate = onBadgeChange;
  if (initialized) return;
  initialized = true;

  const inputA = document.getElementById("compare-input-a");
  const inputB = document.getElementById("compare-input-b");
  const loadA = document.getElementById("compare-load-a");
  const loadB = document.getElementById("compare-load-b");
  const clearBtn = document.getElementById("compare-clear-btn");

  if (loadA && inputA) {
    loadA.addEventListener("click", () => loadComparisonSlot("a", inputA.value));
    inputA.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); loadComparisonSlot("a", inputA.value); }
    });
  }

  if (loadB && inputB) {
    loadB.addEventListener("click", () => loadComparisonSlot("b", inputB.value));
    inputB.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); loadComparisonSlot("b", inputB.value); }
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      slots = { a: null, b: null };
      if (inputA) inputA.value = "";
      if (inputB) inputB.value = "";
      renderSlotPreview("a");
      renderSlotPreview("b");
      updateBadge();
      renderComparisonDashboard();
    });
  }

  document.querySelectorAll("[data-compare-pair]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const [first, second] = btn.dataset.comparePair.split("|");
      await Promise.all([
        loadComparisonSlot("a", first, { silent: true }),
        loadComparisonSlot("b", second, { silent: true }),
      ]);
      showToast(`Comparing ${first} vs ${second}`, "success");
    });
  });

  window.addEventListener("gitscope:themechange", () => {
    if (slots.a && slots.b) renderComparisonDashboard();
  });

  window.addEventListener("gitscope:viewchange", (e) => {
    if (e.detail?.view === "compare" && slots.a && slots.b) {
      requestAnimationFrame(() => renderComparisonDashboard());
    }
  });

  renderSlotPreview("a");
  renderSlotPreview("b");
  renderComparisonDashboard();
}
