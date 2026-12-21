/* ==========================================================================
   api.js — GitHub REST API client, caching, rate-limit tracking & helpers
   ========================================================================== */

const API_BASE = "https://api.github.com";
const CACHE_PREFIX = "gitscope_cache_";
const DEFAULT_TTL_MS = 15 * 60 * 1000; // 15 minutes
const MAX_CACHE_ENTRIES = 80;

export const FALLBACK_AVATAR =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='32' fill='%23F0FDF4'/%3E%3Ccircle cx='32' cy='25' r='11' fill='%234B5563'/%3E%3Cpath d='M12 54c4-11 13-16 20-16s16 5 20 16' fill='%234B5563'/%3E%3C/svg%3E";

const memoryCache = new Map();
let rateLimitState = {
  limit: 60,
  remaining: null,
  reset: null,
};
let rateLimitListener = null;

export class GitHubApiError extends Error {
  constructor(message, status = 0, isRateLimit = false, resetAt = null) {
    super(message);
    this.name = "GitHubApiError";
    this.status = status;
    this.isRateLimit = isRateLimit;
    this.resetAt = resetAt;
  }
}

export function onRateLimitUpdate(fn) {
  rateLimitListener = fn;
  if (typeof fn === "function") fn(getRateLimitState());
}

export function getRateLimitState() {
  return { ...rateLimitState };
}

function updateRateLimitFromHeaders(headers) {
  const limit = headers.get("X-RateLimit-Limit");
  const remaining = headers.get("X-RateLimit-Remaining");
  const reset = headers.get("X-RateLimit-Reset");
  if (limit !== null && remaining !== null) {
    rateLimitState = {
      limit: Number(limit),
      remaining: Number(remaining),
      reset: reset ? Number(reset) * 1000 : null,
    };
    if (typeof rateLimitListener === "function") {
      rateLimitListener(getRateLimitState());
    }
  }
}

function getCacheKey(url) {
  return `${CACHE_PREFIX}${url}`;
}

function readCache(url, ttlMs = DEFAULT_TTL_MS) {
  const key = getCacheKey(url);
  const now = Date.now();

  if (memoryCache.has(key)) {
    const entry = memoryCache.get(key);
    if (now - entry.ts < ttlMs) {
      return entry;
    }
    memoryCache.delete(key);
  }

  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const entry = JSON.parse(raw);
    if (now - entry.ts < ttlMs) {
      memoryCache.set(key, entry);
      return entry;
    }
    sessionStorage.removeItem(key);
  } catch {
    // Ignore storage read issues
  }
  return null;
}

function writeCache(url, data, linkHeader = "") {
  const key = getCacheKey(url);
  const entry = { ts: Date.now(), data, linkHeader };
  memoryCache.set(key, entry);

  if (memoryCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    memoryCache.delete(oldestKey);
  }

  try {
    sessionStorage.setItem(key, JSON.stringify(entry));
  } catch {
    // Ignore QuotaExceededError safely
  }
}

export function clearApiCache() {
  memoryCache.clear();
  try {
    const keysToRemove = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) keysToRemove.push(k);
    }
    keysToRemove.forEach((k) => sessionStorage.removeItem(k));
  } catch {
    // Ignore
  }
}

export function getCacheEntryCount() {
  let count = memoryCache.size;
  try {
    let sCount = 0;
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) sCount++;
    }
    count = Math.max(count, sCount);
  } catch {
    // Ignore
  }
  return count;
}

async function request(path, { useCache = true, ttlMs = DEFAULT_TTL_MS, signal, includeMeta = false } = {}) {
  const url = path.startsWith("http") ? path : `${API_BASE}${path}`;

  if (useCache) {
    const cached = readCache(url, ttlMs);
    if (cached) {
      return includeMeta ? { data: cached.data, linkHeader: cached.linkHeader } : cached.data;
    }
  }

  let response;
  try {
    response = await fetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
      },
      signal,
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new GitHubApiError("Network error. Please check your internet connection and try again.", 0);
  }

  updateRateLimitFromHeaders(response.headers);

  if (!response.ok) {
    let message = `GitHub API returned status ${response.status}.`;
    try {
      const errBody = await response.json();
      if (errBody && errBody.message) message = errBody.message;
    } catch {
      // keep fallback message
    }

    const remaining = response.headers.get("X-RateLimit-Remaining");
    const reset = response.headers.get("X-RateLimit-Reset");
    const resetAt = reset ? new Date(Number(reset) * 1000) : null;
    const isRateLimit = response.status === 429 || (response.status === 403 && remaining === "0");

    if (isRateLimit) {
      const timeStr = resetAt ? resetAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "shortly";
      throw new GitHubApiError(
        `GitHub API rate limit reached. Your quota resets at ${timeStr}. Cached views remain available.`,
        response.status,
        true,
        resetAt
      );
    }

    if (response.status === 404) {
      throw new GitHubApiError("The requested GitHub resource could not be found.", 404);
    }

    if (response.status === 422) {
      throw new GitHubApiError("Invalid search query or filters. Try simplifying your search terms.", 422);
    }

    throw new GitHubApiError(message, response.status);
  }

  const data = await response.json();
  const linkHeader = response.headers.get("Link") || "";

  if (useCache) {
    writeCache(url, data, linkHeader);
  }

  return includeMeta ? { data, linkHeader } : data;
}

function parseLastPageCount(linkHeader, fallbackLength = 0) {
  if (!linkHeader) return fallbackLength;
  const match = linkHeader.match(/[?&]page=(\d+)[^>]*>;\s*rel="last"/i);
  return match ? Number(match[1]) : fallbackLength;
}

// ---------------- GitHub REST API Endpoints ----------------

export async function searchRepositories({ query, sort = "stars", order = "desc", page = 1, perPage = 12, signal, useCache = true }) {
  const params = new URLSearchParams({
    q: query,
    page: String(page),
    per_page: String(perPage),
  });
  if (sort) {
    params.set("sort", sort);
    params.set("order", order);
  }
  return request(`/search/repositories?${params.toString()}`, { signal, useCache });
}

export async function searchUsers({ query, page = 1, perPage = 12, signal, useCache = true }) {
  const params = new URLSearchParams({
    q: query,
    page: String(page),
    per_page: String(perPage),
  });
  return request(`/search/users?${params.toString()}`, { signal, useCache });
}

export async function getUser(username, { useCache = true, signal } = {}) {
  return request(`/users/${encodeURIComponent(username.trim())}`, { useCache, signal });
}

export async function getUserRepos(username, { sort = "updated", perPage = 100, page = 1, useCache = true, signal } = {}) {
  const params = new URLSearchParams({
    sort,
    per_page: String(perPage),
    page: String(page),
  });
  return request(`/users/${encodeURIComponent(username.trim())}/repos?${params.toString()}`, { useCache, signal });
}

export async function getRepository(owner, repo, { useCache = true, signal } = {}) {
  return request(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, { useCache, signal });
}

export async function getContributors(owner, repo, perPage = 12, { useCache = true } = {}) {
  return request(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contributors?per_page=${perPage}`, { useCache });
}

export async function getContributorsCount(owner, repo) {
  const { data, linkHeader } = await request(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contributors?per_page=1&anon=1`,
    { includeMeta: true }
  );
  return parseLastPageCount(linkHeader, Array.isArray(data) ? data.length : 0);
}

export async function getCommits(owner, repo, perPage = 12) {
  return request(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits?per_page=${perPage}`);
}

export async function getLanguages(owner, repo) {
  return request(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/languages`);
}

export async function getReadme(owner, repo) {
  return request(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/readme`);
}

export async function getReleases(owner, repo, perPage = 6) {
  return request(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases?per_page=${perPage}`);
}

export async function getIssues(owner, repo, perPage = 12) {
  return request(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?state=open&sort=updated&per_page=${perPage}`);
}

export async function getOpenPullRequestsCount(owner, repo) {
  const { data, linkHeader } = await request(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?state=open&per_page=1`,
    { includeMeta: true }
  );
  return parseLastPageCount(linkHeader, Array.isArray(data) ? data.length : 0);
}

export async function fetchRateLimit() {
  const data = await request("/rate_limit", { useCache: false });
  if (data && data.resources && data.resources.core) {
    const core = data.resources.core;
    rateLimitState = {
      limit: core.limit,
      remaining: core.remaining,
      reset: core.reset * 1000,
    };
    if (typeof rateLimitListener === "function") rateLimitListener(getRateLimitState());
  }
  return rateLimitState;
}

// ---------------- Safe Helpers & Formatters ----------------

const LANG_COLORS = {
  JavaScript: "#f1e05a",
  TypeScript: "#3178c6",
  Python: "#3572A5",
  Java: "#b07219",
  Go: "#00ADD8",
  Rust: "#dea584",
  "C++": "#f34b7d",
  C: "#555555",
  "C#": "#178600",
  HTML: "#e34c26",
  CSS: "#563d7c",
  SCSS: "#c6538c",
  PHP: "#4F5D95",
  Ruby: "#701516",
  Swift: "#F05138",
  Kotlin: "#A97BFF",
  Shell: "#89e051",
  Vue: "#41b883",
  Dart: "#00B4AB",
  Jupyter: "#DA5B0B",
  "Jupyter Notebook": "#DA5B0B",
  Lua: "#000080",
  Zig: "#ec915c",
  Elixir: "#6e4a7e",
  Scala: "#c22d40",
  R: "#198CE7",
  Dockerfile: "#384d54",
  Markdown: "#083fa1",
};

export function getLanguageColor(lang) {
  if (!lang) return "#64748b";
  return LANG_COLORS[lang] || "#38bdf8";
}

export function drawRoundedRect(ctx, x, y, w, h, radii = 4) {
  const r = Array.isArray(radii)
    ? radii
    : [radii, radii, radii, radii];
  const [tl, tr, br, bl] = r.map((v) => Math.max(0, Math.min(v, w / 2, h / 2)));
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + tr);
  ctx.lineTo(x + w, y + h - br);
  ctx.quadraticCurveTo(x + w, y + h, x + w - br, y + h);
  ctx.lineTo(x + bl, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - bl);
  ctx.lineTo(x, y + tl);
  ctx.quadraticCurveTo(x, y, x + tl, y);
  ctx.closePath();
}

export function sanitizeUrl(rawUrl, fallback = "") {
  if (!rawUrl || typeof rawUrl !== "string") return fallback;
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed, window.location.href);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
  } catch {
    return fallback;
  }
  return fallback;
}

export function formatNumber(num) {
  const n = Number(num) || 0;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  return n.toLocaleString();
}

export function formatDate(dateStr) {
  if (!dateStr) return "—";
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function timeAgo(dateStr) {
  if (!dateStr) return "—";
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return "—";
  const seconds = Math.floor((Date.now() - d.getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  const years = Math.floor(days / 365);
  return `${years}y ago`;
}

export function debounce(fn, delay = 350) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

const RESERVED_GITHUB_OWNERS = new Set([
  "about", "explore", "topics", "trending", "collections", "events", "sponsors",
  "settings", "notifications", "issues", "pulls", "marketplace", "pricing",
  "features", "enterprise", "login", "signup", "join", "search", "orgs",
  "organizations", "security", "codespaces", "copilot", "actions", "apps",
  "stars", "watching", "new", "gist", "site", "contact", "terms", "privacy",
]);

export function validateGitHubRepoInput(rawInput) {
  if (!rawInput || typeof rawInput !== "string" || !rawInput.trim()) {
    return { ok: false, error: "Please paste a GitHub repository URL or enter owner/repository." };
  }

  const trimmed = rawInput.trim();
  let owner = "";
  let repo = "";

  // Case 1: Full URL (with or without protocol)
  if (/^https?:\/\//i.test(trimmed) || /^(www\.)?github\.com\//i.test(trimmed)) {
    let urlObj;
    try {
      const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      urlObj = new URL(normalized);
    } catch {
      return { ok: false, error: "Invalid URL format. Example: https://github.com/facebook/react" };
    }

    const host = urlObj.hostname.toLowerCase();
    if (host !== "github.com" && host !== "www.github.com") {
      return { ok: false, error: "Only github.com repository URLs are supported." };
    }

    const segments = urlObj.pathname.split("/").filter(Boolean);
    if (segments.length < 2) {
      return { ok: false, error: "Please include both owner and repository name (e.g. https://github.com/facebook/react)." };
    }
    if (segments.length > 2) {
      return { ok: false, error: "Please paste the main repository URL without extra paths like /issues, /blob, or /tree." };
    }

    owner = segments[0];
    repo = segments[1].replace(/\.git$/i, "");
  } else {
    // Reject obvious non-GitHub URLs or invalid inputs
    if (trimmed.includes("://") || /\s/.test(trimmed)) {
      return { ok: false, error: "Invalid repository format. Use https://github.com/owner/repo or owner/repo." };
    }

    const cleaned = trimmed.replace(/^\/+|\/+$/g, "");
    const parts = cleaned.split("/").filter(Boolean);
    if (parts.length !== 2) {
      return { ok: false, error: "Invalid format. Enter https://github.com/owner/repo or owner/repo." };
    }
    owner = parts[0];
    repo = parts[1].replace(/\.git$/i, "");
  }

  if (RESERVED_GITHUB_OWNERS.has(owner.toLowerCase())) {
    return { ok: false, error: `That looks like a GitHub ${owner} page, not a repository URL.` };
  }

  const validOwner = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner);
  const validRepo = /^[A-Za-z0-9._-]{1,100}$/.test(repo) && repo !== "." && repo !== "..";

  if (!validOwner || !validRepo) {
    return { ok: false, error: "Invalid GitHub owner or repository name. Example: https://github.com/facebook/react" };
  }

  return { ok: true, owner, repo };
}

export function parseRepoFullName(input) {
  const result = validateGitHubRepoInput(input);
  return result.ok ? { owner: result.owner, repo: result.repo } : null;
}

export function decodeBase64Utf8(base64) {
  try {
    const clean = base64.replace(/\s/g, "");
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder("utf-8").decode(bytes);
  } catch {
    return "";
  }
}

export function createEl(tag, options = {}, children = []) {
  const el = document.createElement(tag);
  if (options.className) el.className = options.className;
  if (options.text !== undefined) el.textContent = options.text;
  if (options.type) el.type = options.type;
  if (options.title) el.title = options.title;
  if (options.href) el.href = sanitizeUrl(options.href, "#");
  if (options.target) el.target = options.target;
  if (options.rel) el.rel = options.rel;
  if (options.src) el.src = sanitizeUrl(options.src);
  if (options.alt !== undefined) el.alt = options.alt;
  if (options.attrs) {
    for (const [k, v] of Object.entries(options.attrs)) {
      if (v !== undefined && v !== null) el.setAttribute(k, String(v));
    }
  }
  if (options.dataset) {
    for (const [k, v] of Object.entries(options.dataset)) {
      el.dataset[k] = String(v);
    }
  }
  if (options.onClick) {
    el.addEventListener("click", options.onClick);
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === "string" || typeof child === "number") {
      el.appendChild(document.createTextNode(String(child)));
    } else {
      el.appendChild(child);
    }
  }
  return el;
}

const SVG_NS = "http://www.w3.org/2000/svg";

export function createIcon(pathMarkupNodes, size = 14, filled = false) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", filled ? "currentColor" : "none");
  svg.setAttribute("stroke", filled ? "none" : "currentColor");
  svg.setAttribute("stroke-width", "1.9");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  for (const def of pathMarkupNodes) {
    const node = document.createElementNS(SVG_NS, def.tag);
    for (const [k, v] of Object.entries(def.attrs)) {
      node.setAttribute(k, String(v));
    }
    svg.appendChild(node);
  }
  return svg;
}

export const ICONS = {
  star: (filled = false, size = 14) =>
    createIcon([{ tag: "polygon", attrs: { points: "12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" } }], size, filled),
  fork: (size = 14) =>
    createIcon([
      { tag: "circle", attrs: { cx: 12, cy: 18, r: 3 } },
      { tag: "circle", attrs: { cx: 6, cy: 6, r: 3 } },
      { tag: "circle", attrs: { cx: 18, cy: 6, r: 3 } },
      { tag: "path", attrs: { d: "M18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9" } },
      { tag: "path", attrs: { d: "M12 12v3" } },
    ], size),
  eye: (size = 14) =>
    createIcon([
      { tag: "path", attrs: { d: "M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" } },
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 3 } },
    ], size),
  issue: (size = 14) =>
    createIcon([
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 9 } },
      { tag: "line", attrs: { x1: 12, y1: 8, x2: 12, y2: 12 } },
      { tag: "line", attrs: { x1: 12, y1: 16, x2: 12.01, y2: 16 } },
    ], size),
  bookmark: (filled = false, size = 15) =>
    createIcon([{ tag: "path", attrs: { d: "m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z" } }], size, filled),
  compare: (size = 14) =>
    createIcon([
      { tag: "path", attrs: { d: "M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" } },
    ], size),
  external: (size = 13) =>
    createIcon([
      { tag: "path", attrs: { d: "M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" } },
    ], size),
  location: (size = 14) =>
    createIcon([
      { tag: "path", attrs: { d: "M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" } },
      { tag: "circle", attrs: { cx: 12, cy: 10, r: 3 } },
    ], size),
  link: (size = 14) =>
    createIcon([
      { tag: "path", attrs: { d: "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" } },
      { tag: "path", attrs: { d: "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" } },
    ], size),
  building: (size = 14) =>
    createIcon([
      { tag: "rect", attrs: { width: 16, height: 20, x: 4, y: 2, rx: 2 } },
      { tag: "path", attrs: { d: "M9 22v-4h6v4M8 6h.01M16 6h.01M12 6h.01M12 10h.01M16 10h.01M8 10h.01M12 14h.01M16 14h.01M8 14h.01" } },
    ], size),
  calendar: (size = 14) =>
    createIcon([
      { tag: "rect", attrs: { width: 18, height: 18, x: 3, y: 4, rx: 2 } },
      { tag: "path", attrs: { d: "M16 2v4M8 2v4M3 10h18" } },
    ], size),
  trash: (size = 14) =>
    createIcon([
      { tag: "path", attrs: { d: "M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" } },
    ], size),
  search: (size = 16) =>
    createIcon([
      { tag: "circle", attrs: { cx: 11, cy: 11, r: 8 } },
      { tag: "path", attrs: { d: "m21 21-4.3-4.3" } },
    ], size),
  alert: (size = 18) =>
    createIcon([
      { tag: "circle", attrs: { cx: 12, cy: 12, r: 10 } },
      { tag: "line", attrs: { x1: 12, y1: 8, x2: 12, y2: 12 } },
      { tag: "line", attrs: { x1: 12, y1: 16, x2: 12.01, y2: 16 } },
    ], size),
  repo: (size = 14) =>
    createIcon([
      { tag: "path", attrs: { d: "M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" } },
    ], size),
};

// ---------------- Safe DOM-based Markdown Renderer ----------------

function resolveRepoRelativeUrl(url, owner, repo, branch = "HEAD", isImage = false) {
  if (!url) return "";
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^(javascript|data|vbscript):/i.test(trimmed)) return "";
  if (trimmed.startsWith("#")) return trimmed;
  if (!owner || !repo) return "";
  const cleanPath = trimmed.replace(/^\.?\//, "");
  if (isImage) {
    return `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${cleanPath}`;
  }
  return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/blob/${encodeURIComponent(branch)}/${cleanPath}`;
}

function stripInlineHtmlSafely(text) {
  // Convert simple <img src="..." alt="..."> tags into markdown image syntax so README badges/logos survive cleanly
  let out = text.replace(/<img\s+[^>]*src=["']([^"']+)["'][^>]*>/gi, (tag, src) => {
    const altMatch = tag.match(/alt=["']([^"']*)["']/i);
    return `![${altMatch ? altMatch[1] : ""}](${src})`;
  });
  // Strip remaining inline HTML tags while keeping their text content
  out = out.replace(/<\/?[a-z][^>]*>/gi, "");
  return out;
}

function appendInlineMarkdown(parent, rawText, context) {
  const text = stripInlineHtmlSafely(rawText);
  // Handle nested badge syntax [![alt](imgUrl)](linkUrl) first, then regular images/links/code/formatting
  const pattern = /(\[!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\]\(([^)\s]+)(?:\s+"[^"]*")?\))|(!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\))|(\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\))|(`([^`]+)`)|(\*\*([^*]+)\*\*)|(__([^_]+)__)|(\*([^*\n]+)\*)|(~~([^~]+)~~)/g;
  let lastIndex = 0;
  let match;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }

    if (match[1]) {
      // Nested image link badge [![alt](img)](href)
      const imgUrl = resolveRepoRelativeUrl(match[3], context.owner, context.repo, context.branch, true);
      const linkUrl = resolveRepoRelativeUrl(match[4], context.owner, context.repo, context.branch, false);
      const img = document.createElement("img");
      if (imgUrl) {
        img.src = sanitizeUrl(imgUrl);
        img.alt = match[2] || "";
        img.loading = "lazy";
        img.className = "readme-inline-badge";
      }
      if (linkUrl && !linkUrl.startsWith("#")) {
        const a = document.createElement("a");
        a.href = sanitizeUrl(linkUrl, "#");
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.appendChild(imgUrl ? img : document.createTextNode(match[2] || "link"));
        parent.appendChild(a);
      } else if (imgUrl) {
        parent.appendChild(img);
      }
    } else if (match[5]) {
      // Image ![alt](url)
      const resolved = resolveRepoRelativeUrl(match[7], context.owner, context.repo, context.branch, true);
      if (resolved) {
        const img = document.createElement("img");
        img.src = sanitizeUrl(resolved);
        img.alt = match[6] || "";
        img.loading = "lazy";
        parent.appendChild(img);
      } else {
        parent.appendChild(document.createTextNode(match[6] || ""));
      }
    } else if (match[8]) {
      // Link [text](url)
      const rawHref = match[10];
      const resolved = resolveRepoRelativeUrl(rawHref, context.owner, context.repo, context.branch, false);
      if (resolved && !resolved.startsWith("#")) {
        const a = document.createElement("a");
        a.href = sanitizeUrl(resolved, "#");
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        appendInlineMarkdown(a, match[9], context);
        parent.appendChild(a);
      } else {
        const span = document.createElement("span");
        span.textContent = match[9];
        parent.appendChild(span);
      }
    } else if (match[11]) {
      const code = document.createElement("code");
      code.textContent = match[12];
      parent.appendChild(code);
    } else if (match[13] || match[15]) {
      const strong = document.createElement("strong");
      strong.textContent = match[14] || match[16];
      parent.appendChild(strong);
    } else if (match[17]) {
      const em = document.createElement("em");
      em.textContent = match[18];
      parent.appendChild(em);
    } else if (match[19]) {
      const del = document.createElement("del");
      del.textContent = match[20];
      parent.appendChild(del);
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    parent.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

export function renderSafeMarkdown(markdown, { owner = "", repo = "", branch = "HEAD" } = {}) {
  const container = document.createElement("div");
  container.className = "readme-content";

  if (!markdown || !markdown.trim()) {
    container.appendChild(createEl("p", { text: "No README content available." }));
    return container;
  }

  // Strip raw HTML comments to keep output clean
  const cleaned = markdown.replace(/<!--[\s\S]*?-->/g, "");
  const lines = cleaned.replace(/\r\n/g, "\n").split("\n");
  const ctx = { owner, repo, branch };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trim().startsWith("```")) {
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      code.textContent = codeLines.join("\n");
      pre.appendChild(code);
      container.appendChild(pre);
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s*(---+|\*\*\*+|___+)\s*$/.test(line)) {
      container.appendChild(document.createElement("hr"));
      i++;
      continue;
    }

    // Heading
    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = Math.min(headingMatch[1].length, 4);
      const h = document.createElement(`h${level}`);
      appendInlineMarkdown(h, headingMatch[2].replace(/\s*#+\s*$/, ""), ctx);
      container.appendChild(h);
      i++;
      continue;
    }

    // Blockquote
    if (line.trim().startsWith(">")) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      const bq = document.createElement("blockquote");
      appendInlineMarkdown(bq, quoteLines.join(" "), ctx);
      container.appendChild(bq);
      continue;
    }

    // Markdown table
    if (line.includes("|") && i + 1 < lines.length && /^\s*\|?\s*[-:]+[-|\s:]*$/.test(lines[i + 1])) {
      const parseCells = (row) =>
        row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
      const headers = parseCells(line);
      i += 2; // skip separator
      const table = document.createElement("table");
      const thead = document.createElement("thead");
      const trHead = document.createElement("tr");
      headers.forEach((cell) => {
        const th = document.createElement("th");
        appendInlineMarkdown(th, cell, ctx);
        trHead.appendChild(th);
      });
      thead.appendChild(trHead);
      table.appendChild(thead);

      const tbody = document.createElement("tbody");
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        const tr = document.createElement("tr");
        parseCells(lines[i]).forEach((cell) => {
          const td = document.createElement("td");
          appendInlineMarkdown(td, cell, ctx);
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
        i++;
      }
      table.appendChild(tbody);
      container.appendChild(table);
      continue;
    }

    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const ul = document.createElement("ul");
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const li = document.createElement("li");
        appendInlineMarkdown(li, lines[i].replace(/^\s*[-*+]\s+/, ""), ctx);
        ul.appendChild(li);
        i++;
      }
      container.appendChild(ul);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const ol = document.createElement("ol");
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const li = document.createElement("li");
        appendInlineMarkdown(li, lines[i].replace(/^\s*\d+\.\s+/, ""), ctx);
        ol.appendChild(li);
        i++;
      }
      container.appendChild(ol);
      continue;
    }

    // Skip standalone raw HTML tag lines safely by rendering nothing for closing tags or stripping tags
    if (/^\s*<\/?[a-z][^>]*>\s*$/i.test(line)) {
      i++;
      continue;
    }

    // Paragraph (combine consecutive plain lines)
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("```") &&
      !lines[i].trim().startsWith(">") &&
      !/^#{1,6}\s+/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    if (paraLines.length) {
      const p = document.createElement("p");
      appendInlineMarkdown(p, paraLines.join(" "), ctx);
      container.appendChild(p);
    }
  }

  return container;
}

// Extract a documented section (e.g. Features or Installation) from raw README Markdown
export function extractReadmeSection(markdown, headingKeywords = []) {
  if (!markdown || !headingKeywords.length) return "";
  const cleaned = markdown.replace(/<!--[\s\S]*?-->/g, "").replace(/\r\n/g, "\n");
  const lines = cleaned.split("\n");

  let startIdx = -1;
  let startLevel = 0;
  let inCode = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;

    const match = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (!match) continue;
    const level = match[1].length;
    // Remove emojis, markdown symbols, punctuation for flexible matching
    const headingText = match[2].toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();

    if (startIdx === -1) {
      const hit = headingKeywords.some((kw) => headingText === kw || headingText.startsWith(kw + " ") || headingText.includes(" " + kw));
      if (hit) {
        startIdx = i + 1;
        startLevel = level;
      }
    } else if (level <= startLevel) {
      return lines.slice(startIdx, i).join("\n").trim();
    }
  }

  if (startIdx !== -1) {
    return lines.slice(startIdx).join("\n").trim();
  }
  return "";
}
