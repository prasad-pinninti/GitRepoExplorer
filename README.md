# GitScope — GitHub Project Explorer

**GitScope** is a clean, lightweight web app for discovering and analyzing open-source GitHub repositories. It is built with pure **HTML5, CSS3, and Vanilla JavaScript (ES6 modules)** — no frameworks, no build tools, and no backend required.

---

## Features

- **Search Projects** — Search GitHub repositories by keyword, stack, or topic (e.g., *Full Stack*, *MERN Stack*, *React*, *Python*, *AI/ML*).
- **Filter & Sort** — Filter search results by programming language and sort by **Stars** or **Recently updated**. Loads 10 results at a time with a **Load 10 more projects** button.
- **Analyze Repository by URL** — Paste any GitHub repository URL (`https://github.com/owner/repo` or `owner/repo`) to inspect it directly with clear validation and error handling.
- **Project Details Page** — View full repository information, live stats (stars, forks, watchers, subscribers, open issues, repo size), language percentages, **README** (with highlighted Features, Installation, Usage, and Dependencies when documented), **Contributors**, **Recent Commits**, **Releases**, and **Issues & PRs**.
- **Saved Projects** — Bookmark any repository from a card or details page. Saved projects persist in your browser using `localStorage` and appear in the **Saved** page with a live count badge.
- **Recent Searches** — Stores recent searches locally for quick replay.
- **Light & Dark Themes** — Clean green, charcoal, and white light theme with a matching dark mode toggle.
- **Responsive Design** — Works smoothly on desktop, tablet, and mobile screens.

---

## Tech Stack

- **HTML5**
- **CSS3** (custom properties, Grid, Flexbox, responsive media queries)
- **Vanilla JavaScript (ES6+ Modules)**
- **GitHub REST API** (`fetch` + `async/await`)
- **LocalStorage** (saved projects, search history, theme preference)
- **SessionStorage + Memory Cache** (15-minute API response cache)

---

## Project Structure

```text
├── index.html          # Main app shell (Home, Search, Details, Saved, About)
├── css/
│   ├── style.css       # Color theme variables, typography & reset
│   ├── dashboard.css   # Header, page layouts, grids & footer
│   ├── components.css  # Search bars, cards, tabs, README styles & toasts
│   └── responsive.css  # Tablet & mobile breakpoints
├── js/
│   ├── app.js          # Hash router, navbar, homepage & URL analyzer controller
│   ├── api.js          # GitHub REST API client, caching, URL validator & Markdown renderer
│   ├── search.js       # Search results, filters, sorting & pagination
│   ├── repositories.js # Repo cards & full Project Details page
│   ├── bookmarks.js    # Saved projects persistence (LocalStorage)
│   ├── history.js      # Recent searches persistence (LocalStorage)
│   └── theme.js        # Light/dark theme switcher, skeletons & toast helpers
└── assets/
    └── icons/
        ├── logo.svg    # App logo
        └── favicon.svg # Browser tab icon
```

*(Note: The `js/` folder also contains optional legacy modules from an earlier dashboard version — `analytics.js`, `comparison.js`, `trending.js`, and `users.js` — which are not loaded by the current app.)*

---

## How to Run Locally

Because the app uses **ES6 JavaScript modules**, open it through a local HTTP server instead of double-clicking `index.html`:

- **VS Code Live Server**: Right-click `index.html` → **Open with Live Server**.
- **Node.js**:
  ```bash
  npx --yes serve .
  ```
- **Python**:
  ```bash
  python -m http.server 8000
  ```
  Then visit `http://localhost:8000`.

---

## Deploy on GitHub Pages

1. Push all project files to a public GitHub repository.
2. Go to **Settings → Pages**.
3. Under **Build and deployment**, select branch **`main`** and folder **`/ (root)`**, then click **Save**.
4. Your site will be live at https://prasad-pinninti.github.io/GitRepoExplorer/.

---

## Notes

- Uses GitHub's public unauthenticated REST API (no tokens required or exposed).
- Unauthenticated requests are limited to **60 requests per hour** per IP address. GitScope caches API responses for 15 minutes to help avoid hitting the limit.
- Press `/` anywhere in the app to quickly jump to the search bar.
