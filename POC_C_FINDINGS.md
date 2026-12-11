# POC C — "Companion" Discover browser tab

Branch: `worktree-poc-discover-companion-tab` (worktree `.claude/worktrees/poc-discover-companion-tab`).
Context: `TIMELINE_TO_DISCOVER_INVESTIGATE_AS_YOU_GO.md` (option C).

The goal was to see whether Security can send investigations to a single, reused, full standalone
Discover browser tab, without embedding Discover and without touching the Security page.

## What was built

| Piece | Where |
|---|---|
| Protocol (window name, channel name, message types) | `src/platform/plugins/shared/discover/common/companion_channel.ts`, exported from `discover/common` |
| Discover-side listener (`openTab`, `addFilter`, replies with an `ack`) | `discover/public/application/main/components/tabs_view/use_companion_channel.ts`, mounted in `tabs_view.tsx` |
| Security client (`window.open` → channel → locator fallback) | `security_solution/public/discover_companion/send_to_discover_companion.ts` |
| **Investigate in Discover** alert row action (next to Investigate in timeline) | `discover_companion/investigate_in_discover_action.tsx`, wired in `common/components/header_actions/actions.tsx`. The alerts table actions column grows by 1 (`detections/components/alerts_table/index.tsx`) |
| **Add to Discover** cell action (next to Add to timeline) on the `SECURITY_CELL_ACTIONS_DEFAULT` and `_DETAILS_FLYOUT` triggers | `discover_companion/add_to_discover_cell_action.ts`, registered in `app/actions/register.ts` |

### How a click flows
1. **Synchronously in the click handler**, `window.open('', 'kbn-discover-companion')` runs. With an empty URL it
   never navigates an existing tab: it returns (and focuses) the companion tab if this browsing context knows
   it, or opens `about:blank`.
   - This has to happen before any `await`. Otherwise the popup blocker kills it. That is also why we don't
     "ping first, then decide": a ping/heartbeat round trip would lose the user gesture.
2. If the tab is `about:blank` (no companion yet), it is navigated to the Discover locator URL. The locator
   gets `tab: { id: 'new', label }` and an ES|QL query.
3. Otherwise the request is posted on `BroadcastChannel('kbn-discover-companion')`. **Only the Discover instance
   whose `window.name` is the companion name acts on it**, so Discover tabs the user opened themselves are never
   touched. The listener replies with an `ack`.
4. If no `ack` arrives within 1.5s (the companion tab navigated away from Discover, or is still loading), Security
   falls back to navigating the tab with the locator URL. The ack-with-timeout is the liveness check; there is
   no separate heartbeat.

### Where the Discover listener lives, and why
I chose a **small generic Discover feature** (in `TabsView`), not a Security root-profile extension:
- Opening a tab and adding a filter need Discover's internal redux thunks (`openInNewTab`, `addFilter`). Profile
  extension points only get these in specific render contexts (doc viewer, row controls), and there is no
  always-mounted, app-level profile hook.
- There is a precedent: `discover_agent_builder_config.tsx` already lets an external caller (Agent Builder's
  browser tool) dispatch `openInNewTab`. The companion listener is the same idea with a different transport.
- Nothing in it is Security-specific. Any app (Observability, Dashboards...) could use it.
- `addFilter` is Discover's own "filter in/out" thunk, so Add to Discover works the same way Discover's own
  filter-in does: in ES|QL mode it appends `AND field == value` to the `WHERE` (via `appendWhereClauseToESQLQuery`),
  in classic mode it adds a filter pill. Security never edits query text itself.

## Results (desk-tested with headless Chromium/Playwright against this branch, 73 alerts)

| Scenario | Result | Latency |
|---|---|---|
| Investigate in Discover, no companion yet | New browser tab named `kbn-discover-companion`, 1 Discover tab "Alert: Endpoint Security" with `FROM .alerts-security.alerts-default METADATA _id, _index \| WHERE _id == "…"` | **~5.8–6.3s** click → grid rendered (full Kibana bootstrap, dev mode) |
| Investigate in Discover, companion alive | **No new browser tab**; a 2nd Discover tab is created and selected in the companion | **~120–130ms** click → ack (tab created). Grid data follows within about 1s |
| Add to Discover, companion alive | `AND kibana.alert.severity::string == "medium"` appended to the selected tab's query, refetched, toast in Discover and in Security | **~220ms** click → ack |
| Companion tab navigated to another app, then Investigate | No ack → falls back to the locator: the tab reloads into Discover, **all previous Discover tabs restored** (from localStorage) + the new one | **~7.3s** (1.5s ack timeout + reload) |
| A Discover tab the user opened themselves | Ignored (tab count unchanged); only the companion handled the request | — |

Screenshots/scripts are in the session scratchpad (not committed).

## What doesn't work / edge cases

1. **A second Security tab the user opened separately creates a second companion.** `window.open('', name)` only
   finds a named window inside the same browsing-context group (tabs opened from one another). A Security
   tab opened via a bookmark or manual new tab can't see the existing companion, so it opens a new one (cold
   load). After that, **both companions share the name and both apply every broadcast**: a click from Security
   #1 added a tab in both companions (verified).
   - Fix (not built): elect one leader among companions with the Web Locks API
     (`navigator.locks.request('kbn-discover-companion', …)`). Only the lock holder handles requests, and a
     newly opened companion could take over ("newest wins") or close the older one. Cheap, about 20 lines in
     `use_companion_channel.ts`.
   - Still a gap after the fix: Security #2's click opens a new tab anyway. A channel round trip can't happen
     before `window.open`, and a page can't focus another tab without its window reference. A companion that
     receives a request can't call `window.focus()` on itself without user activation either.
2. **Focus is hit-or-miss.** When the companion is found, `window.open('', name)` brings it to the front in
   Chromium. When the request goes over the channel only, nothing changes focus. So the Security tab
   *stays* in front, which can be good ("add to investigation without leaving") or confusing ("did anything
   happen?"). Toasts on both sides help. I'd make this a UX decision: Add to Discover = stay, Investigate =
   switch.
3. **"Add" semantics differ from Timeline.** Timeline's top-level data providers are **OR'd**. Discover's
   filter-in is an **AND** on the current query. Adding `host.name` to an investigation seeded with a single
   `_id` narrows it to nothing useful. To mimic Timeline we'd want either broader seeds (entity-based instead
   of `_id`), or an OR mode for `addFilter` (Discover change: `appendWhereClauseToESQLQuery` only appends AND).
4. **"Active investigation" = selected Discover tab.** Add to Discover targets whatever tab is selected in the
   companion, even one the user created by hand. There is no notion of "the investigation".
5. Seed time range: falls back to `now-30d` when the row's `timestamp` is missing. That happened here; needs
   the right ECS field.
6. Multi-value cells only add their first value (POC shortcut).
7. All strings are hardcoded English (no i18n), there are no tests, and there's no telemetry.

## Discover changes needed for real

- The companion protocol + listener (above): ~150 lines, a small public contract in `discover/common`.
  Discover team review needed on: window name/channel as API, which actions are exposed (`openTab`,
  `addFilter`; maybe `setTimeRange`, `focusTab`), security review (same-origin only, but any Kibana page can
  drive the companion).
- Leader election across companion tabs (Web Locks), see edge case 1.
- Optional: an OR mode for adding conditions (edge case 3).
- Nothing else: **standalone Discover with tabs, sessions and the app menu is used as-is.** No embedding, no
  `DiscoverContainer`, no history/URL isolation work.

## UX notes
- Much better than "open in new tab" today: one Discover tab gathers every investigation as Discover tabs,
  and Security never loses its page.
- The in-place path feels instant. The cold path (~6s in dev, faster in prod builds) only happens once per
  session or after the companion leaves Discover.
- Investigations persist through reloads via Discover's tab localStorage. Saving them as a Discover session
  gives the Timeline "save/open" equivalent for free.
- Missing vs Timeline: seeing investigation and source page *side by side* in one window (users can tile
  browser windows); notes/pins (would belong on the Discover session); a visible "investigation is open"
  indicator in Security (could be driven by companion acks/presence messages).

## Effort to productionize (rough)
| Item | Estimate |
|---|---|
| Discover: harden protocol + listener, Web Locks leader, tests, docs | 1–1.5 weeks |
| Security: proper actions (i18n, privileges, telemetry), entity-based seeds, flyout/other entry points, tests | 1.5–2 weeks |
| UX decisions (focus behavior, AND/OR, presence indicator) + Discover OR mode if wanted | 1 week |
| **Total** | **~3.5–4.5 weeks** for two engineers across Security + Discover |
