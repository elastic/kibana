# POC B — Discover in the chrome sidebar

Branch `worktree-poc-discover-sidebar`, worktree `.claude/worktrees/poc-discover-sidebar`.
Desk-tested on Kibana `--port 5611` against the shared local ES (73 alerts, 173 log docs), viewport 1600×1000.

## What was built

| Piece | Where |
|---|---|
| `discover` added to the sidebar app-id allowlist | `src/core/packages/chrome/sidebar/sidebar/index.ts` |
| Sidebar store: `esql`, `timeRange`, `revision` + actions `investigate`, `addCondition`, `syncFromDiscover` (persisted to localStorage by core) | `discover/public/sidebar/discover_sidebar_store.ts` |
| Sidebar component: `DiscoverContainerInternal` in a `<Router>` on a **memory history**, isolated `QueryService`, store ⇄ state-container sync | `discover/public/sidebar/discover_sidebar_app.tsx` |
| Registration in Discover `setup`, services wired in `start` | `discover/public/plugin.tsx` |
| Public exports (`DISCOVER_SIDEBAR_APP_ID`, state/action types) | `discover/public/index.ts` |
| **Investigate in Discover** alerts-table row action (next to Investigate in timeline) | `security_solution/public/detections/components/alerts_table/timeline_actions/investigate_in_discover_action.tsx`, `common/components/header_actions/actions.tsx`, `alerts_table/index.tsx` (+1 action width) |
| **Add to Discover** cell action (default + details-flyout triggers, after Add to timeline) | `security_solution/public/app/actions/add_to_discover/add_to_discover.ts`, `register.ts`, `constants.ts`, `types.ts` |

Design choice: **Discover owns the sidebar app**, and Security only calls
`chrome.sidebar.getApp('discover').actions.investigate(...)` / `.addCondition(...)`. Any solution can drive
the same panel, and Security doesn't need its own `DiscoverContainer` plumbing for this.

## What works (verified in the running Kibana)

- **Investigate in Discover** opens the sidebar with a new ES|QL investigation:
  `FROM .alerts-security.alerts-<space>, logs-* METADATA _id, _index | WHERE _id == <alert> OR host.name == <host> | SORT | LIMIT 500`,
  with the time range set to ±1h around the alert. Clicking it on another alert while the sidebar is
  open replaces the query in place, without a remount.
- **Add to Discover** adds `| WHERE field == "value"` before a trailing `LIMIT`, refetches, and shows a
  toast. It works with the sidebar open, and **reopens it when closed**, with the condition applied.
  Multi-value cells add one condition per value.
- **No interference with the host page.** The sidebar has its own time range (13:33–15:33) while the
  Security page stays on "Today". No `_a`/`_g`/`_tab` leaks into the host URL.
- **It persists across navigation and reload.** It survives Alerts → Rules → Security dashboards →
  **standalone Discover app**, and a full page reload (state restored from localStorage). Standalone
  Discover (with tabs, its own query and time) and sidebar Discover run side by side without colliding.
- The **Open in Discover** header button sends the current investigation to full Discover in a new
  Discover tab (locator `tab: { id: 'new' }`).

Not verified: write-back of a query edited by hand inside the sidebar (the code subscribes to app
state and timefilter, but I didn't type in Monaco), the details-flyout cell-action trigger, and tsc/eslint
(skipped per POC rules).

## What doesn't work / rough edges

- **Width.** The default is 30% of the viewport (480px at 1600px wide) and the max is 50%. At the
  default, the field list and grid are squeezed side by side and only one grid column plus the summary
  is readable. It is usable for "look at a handful of events", but cramped for real hunting. A sidebar
  variant should collapse the field list by default and probably hide the histogram.
- **No Discover tabs.** `tabsEnabled` in `discover_main_route.tsx:114` requires
  `displayMode === 'standalone'`, and `DiscoverContainerInternal` hardcodes `'embedded'`. So there is one
  investigation at a time. "Investigate" overwrites the current query, so the previous investigation
  is lost unless the user clicks "Open in Discover" first.
- **No save, notes or pins.** Embedded mode has no app menu or Discover session saving.
- `addCondition` is string-appended ES|QL (no AST). `WHERE` lands after `SORT`. It only keeps a trailing
  `LIMIT` last. It uses `==` on whatever type the cell has. Fine for a POC; production should use
  `@kbn/esql-ast` (or ES|QL's own "filter for value" helpers).
- When "Add to Discover" runs with no prior investigation, it defaults to `FROM .alerts-security.alerts-*, logs-*`
  (cross-space wildcard, a POC shortcut).
- The ECS row from the alerts table has `@timestamp` as an array and no `timestamp`, so I had to fall
  back to it (`investigate_in_discover_action.tsx`).
- `discover_sidebar_store.ts` is statically imported by Discover's `plugin.tsx`, which pulls zod +
  `@kbn/core-chrome-sidebar` into Discover's **page-load bundle**. Production should lazy-load it, or
  keep the store config tiny.
- The sidebar is a single global slot. Opening Agent Builder replaces Discover, and vice versa.

## Discover / core changes needed to productionize

1. **Core (Shared UX):** allowlist `discover` in `VALID_SIDEBAR_APP_IDS`. This needs platform approval.
   Possibly also a larger max width or a "maximize" mode for data-heavy apps
   (`sidebar_state_service.ts` `MAX_WIDTH_PERCENT = 0.5`).
2. **Discover:** a first-class "sidebar" display mode instead of reusing `DiscoverContainerInternal`:
   - an isolated history plus state storage. The POC did this from outside with `createMemoryHistory` +
     `createKbnUrlStateStorage` and by overriding `services.history`/`getScopedHistory`. It worked
     without touching Discover internals, but it relies on the `as unknown as ScopedHistory` cast.
   - its own `QueryService` (the POC adds one in `plugin.tsx`, the same pattern as Security's
     `customDataService`).
   - **tabs enabled** in that mode, so Investigate opens a tab instead of overwriting.
   - a compact layout (field list collapsed, chart hidden).
3. **Discover:** a supported programmatic API (`investigate`, `addCondition`, `openInFullDiscover`)
   instead of consumers poking `internalState` / `injectCurrentTab` / `internalActions`. The POC keeps
   this inside the Discover plugin, which is the right owner.
4. **Security:** row and cell actions (done here), Investigate for EQL/threshold/new-terms rules (Timeline
   builds rule-specific providers; this POC only does `_id` + host/user), privileges/feature gating, i18n.

## UX notes

- The "doesn't leave the page" feeling is real: the alerts table stays interactive next to Discover, and
  Investigate / Add feel as immediate as Timeline's.
- It beats Timeline on persistence: it follows the user to **any** Kibana app, including standalone
  Discover, and survives a reload.
- It loses to Timeline on room: Timeline can go full-screen, while the sidebar tops out at half the
  screen. "Open in Discover" is the escape hatch, and it worked well as one.
- Losing the previous investigation on each Investigate is the biggest functional gap. Tabs (or a
  "Pinned investigations" list) are needed.

## Effort estimate to productionize (rough)

| Area | Estimate |
|---|---|
| Core: allowlist + optional wider/maximize mode (Shared UX review) | ~1 week incl. review |
| Discover: sidebar display mode (isolated history/state, own QueryService, compact layout) | 2–3 weeks |
| Discover: tabs inside the sidebar mode | 1–2 weeks (depends on how tied `TabsView` is to standalone/app menu) |
| Discover: public programmatic API + ES|QL AST-based `addCondition` | ~1 week |
| Security: actions for all entry points (alerts table, flyout, entity pages, rule types), privileges, i18n, tests | 2–3 weeks |
| **Total** | **~7–10 engineer-weeks**, mostly Discover-side, so it needs Discover team ownership or buy-in |

Main risk: the Discover team has to accept owning a second, embedded runtime mode long-term. That is
the same "dependency burden" concern raised against `DiscoverContainer`, just moved into Discover.
