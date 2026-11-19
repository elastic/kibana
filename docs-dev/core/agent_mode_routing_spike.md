---
navigation_title: Secondary app routing spike
---

# Secondary app routing spike [agent-mode-routing-spike]

:::{warning}
This is a research spike. Everything described here is experimental and lives on the `spike/agent-mode-routing` branch. Agent Builder opens as the secondary app only with `xpack.agentBuilder.secondaryApp.enabled: true`. The prototype needs the project chrome (serverless, or a stateful space with a solution view), because it relies on the project header and side nav.
:::

## Goal [agent-mode-goal]

Kibana mounts one application at a time. Agent Builder works around this with a `chrome.sidebar` app: a separate surface whose state isn't in the URL. This spike explores a platform capability to replace it: a **primary** and a **secondary** application open at the same time, each rendered into its own slot, with both in the URL.

- **The primary app is today's active app**, for example Dashboards. `currentAppId$`, `navigateToApp`, breadcrumbs, the app menu and `onAppLeave` keep targeting it.
- **The secondary app is opened by adding a second partition to the URL**, for example Agent Builder at `/app/dashboards…/app/agent_builder/…`. It renders in a slot between the primary app and the sidebar, and it changes without remounting the primary.

This spike answers three questions:

1. How can one URL carry two apps, and what does that cost in core?
2. What does an app need to open as the secondary, and which core APIs must stay primary-only?
3. Can Agent Builder's full app in the secondary slot replace its sidebar app, without changing existing chat API callers?

## Summary [agent-mode-summary]

- **The URL is `/app/{primary}{primaryPath}/app/{secondary}{secondaryPath}?{primaryQuery}&_s={secondaryQuery}#{primaryHash}`.** With no secondary segment, it's a plain Kibana URL. The server needs no changes, because `/app/{primary}/{any*}` already renders the bootstrap.
- **A thin history layer in core** shows each app only its own URL. The router, the primary's `ScopedHistory` and the side nav see `/app/{primary}…`; the secondary app gets a `ScopedHistory` over its own segment. Changes to one slot never remount the other.
- **Apps opt in with `App.secondary.mount`**, a separate mount with narrower params. Global chrome APIs stay with the primary app.
- **`navigateToApp` and `getUrlForApp` for the open secondary app target the secondary slot.** Every other app targets the primary slot and keeps the secondary open, so existing navigation needs no changes.
- **Agent Builder renders its full app in the secondary slot.** The existing chat API (`setChatConfig`, `openChat`, attachments) reaches it inside Agent Builder, with no changes to the calling plugins.

## Starting point in core [agent-mode-starting-point]

### One history, one router, one mounted app

- `ApplicationService` creates a single browser `History` with `createBrowserHistory({ basename })`, where `basename` is `http.basePath` (for example `/s/my-space`). See `src/core/packages/application/browser-internal/src/application_service.tsx`.
- `AppRouter` renders one `<Route>` per registered `appRoute` inside a single `Router`, and mounts exactly one `AppContainer` into the single `AppWrapper` slot of `GridLayout`. See `ui/app_router.tsx` and `src/core/packages/chrome/layout/core-chrome-layout/layouts/grid/grid_layout.tsx`.
- `AppContainer` remounts the app when its route match path (`appPath`), `appId`, `mounter`, or status changes. In-app navigation does not remount.

### `currentAppId$` and its consumers

`currentAppId$` is set in `wrapMount`, synchronously before the app's `mount` runs. When it changes:

- chrome resets per-app state (breadcrumbs, app menu, help extension, doc title) in `app_change_handler.ts`;
- the execution context is cleared and re-tagged;
- `core_system.ts` closes all overlay flyouts;
- analytics uses it for the first "Kibana loaded" event.

The secondary app must not look like the current app to any of these consumers.

### `ScopedHistory` has a fixed base

Each app gets a `CoreScopedHistory` whose `basePath` is the route match path. When the parent history moves outside that base, the scoped history deactivates permanently and the app must be remounted. Any secondary state placed in the primary's path would therefore remount the primary whenever it changes, unless the primary never sees the secondary part of the URL.

### Two ways links are built

- `getUrlForApp` and `navigateToUrl` (through `parseAppUrl`) use `http.basePath` plus the app's `appRoute`.
- Locators, `http.basePath.prepend('/app/...')`, and raw `href`s produce `/app/{id}/...` directly. Core's `GlobalRedirectAppLink` routes same-origin `<a href>` clicks through `navigateToUrl`.

Any two-app URL scheme has to survive both.

### Existing Agent Builder chat API callers

Other plugins already call the Agent Builder start contract (`setChatConfig`, `clearChatConfig`, `openChat`, `toggleChat`, `addAttachment`, `removeAttachment`): Discover, Security Solution, dashboard actions, alerting auto-attach, and others. Today those calls reach Agent Builder's `chrome.sidebar` app.

## URL [agent-mode-url]

`/app/{primary}{primaryPath}/app/{secondary}{secondaryPath}?{primaryQuery}&_s={secondaryQuery}#{primaryHash}`

For example, Dashboards with an Agent Builder conversation open next to it:

`/app/dashboards/app/agent_builder/agents/a1/conversations/c1?_s=foo%3Dbar#/view/7adf…?_g=(…)`

- **The primary app keeps the real query and hash**, byte for byte, so hash-routed apps such as Dashboards work as the primary unchanged.
- **The secondary app has a path and a query, but no hash.** Its path sits in the URL path, and its query is percent-encoded into `_s`. `_s` is omitted when the secondary has no query.
- **Core splits at the first `/app/{id}` after the primary's own route where `{id}` can open in the secondary slot.** An `/app/{id}` segment naming any other registered app, such as `/app/dashboards/app/discover` (no secondary mount) or an allowlisted app the user can't access, is stripped from the URL together with `_s`. Segments that don't name a registered app are left in the primary path.
- **The same app in both slots collapses to the primary.** `/app/agent_builder/…/app/agent_builder/…` is rewritten to `/app/agent_builder/…`.
- **Secondary apps must use the default `/app/{id}` route.** Primary apps can use any route.

The parser and formatter live in `secondary/secondary_url.ts`.

## Prototype design [agent-mode-prototype]

```mermaid
flowchart LR
  browser["Browser URL"] --> controller["SecondaryAppController (parse/format)"]
  controller --> primaryHistory["PrimaryHistory"]
  controller --> secondaryHistory["SecondaryHistory"]
  primaryHistory --> router["AppRouter + AppContainer"]
  primaryHistory --> nav["Project side nav"]
  secondaryHistory --> secondaryApp["Secondary app ScopedHistory"]
  controller --> layout["GridLayout secondary slot"]
```

Core changes, all in `src/core/packages/application/browser-internal` unless noted:

- `secondary/secondary_url.ts`: splits and formats two-app URLs.
- `secondary/secondary_app_controller.ts`: secondary registration (allowlisted ids), `currentSecondaryApp$`, `primaryApp$`, `open`, `close`, `promote`, and translation between browser and app URLs.
- `secondary/primary_history.ts`: a `History` that exposes the primary app's location and writes the combined URL. With no secondary app, it passes every call straight through.
- `secondary/secondary_history.ts`: a `History` over the secondary's segment. Its listeners only hear about changes to the secondary's location, and `block` is a no-op because the primary app owns leave confirmations.
- **Both histories' `createHref` stay in their own URL space.** `kbn_url_storage` derives base paths and "is this a hash history" from `createHref`, so an href carrying the other app's path or hash corrupts it. In the browser, the secondary's `createHref` included the primary's `#/list?_g=…`, and Agent Builder's Skills page was rewritten to `/app/agent_builder/list`.
- `application_service.tsx`: registers `App.secondary`, wraps the browser history, routes `navigateToApp` and `getUrlForApp` for the open secondary app to the secondary slot, and has `navigateToUrl` accept two-app URLs without a full reload.
- `ui/secondary_app_container.tsx`: mounts the secondary app once with a `CoreScopedHistory` over its route, and keeps it mounted across primary app changes.
- `@kbn/ui-chrome-layout` gains an experimental `secondary` slot and `secondaryWidth`. The grid columns are `navigation, application, secondary, sidebar`.
- The secondary slot is built like the sidebar:
  - **Slot:** `LayoutSecondary` takes the same application margins as `LayoutSidebar`.
  - **Variables:** `LayoutGlobalCSS` sets `secondary.top`, `secondary.left`, `secondary.width`, and `secondary.borderRadius`, the framed radius in the project chrome.
  - **Panel:** `SecondaryPanel` (`@kbn/core-chrome-browser-components`) mirrors `SidebarPanel`, with the radius variable, the high-contrast outline and an `xs` shadow.
  - **Resize:** both panels share `PanelResizeHandle`, which now takes the width as a prop. It's a standalone `EuiResizableButton` with EUI's grab handle, filling the 16 px gap between two panels; it reaches back into the previous panel's 8 px right margin. `EuiResizableContainer` was ruled out: it sizes flex panels in percentages, so the chrome's pixel-based layout variables would have to come from measurement, and the primary app would render inside an `EuiResizablePanel` with its own scroll wrapper.
  - **Width:** the controller owns the width with the sidebar's bounds (320 px minimum, 30% of the viewport by default, 50% maximum), persisted in `localStorage`.

How existing link paths behave with a secondary app open:

| Link source | Behavior |
|---|---|
| `navigateToApp`, `navigateToUrl` with a plain app URL | Navigates the primary app; the secondary stays open. |
| `navigateToApp`, `getUrlForApp` for the open secondary app | Navigates the secondary app in place. |
| `getUrlForApp` | Returns a two-app URL, so open-in-new-tab keeps the secondary open. |
| `history.createHref` (React Router links, `reactRouterNavigate`) | Returns the slot's own URL. A click keeps both apps, because it goes through `push`. Open-in-new-tab opens that app alone. |
| Raw `href`s built with `http.basePath.prepend('/app/…')`, locators | A click keeps the secondary open, through `GlobalRedirectAppLink` and `navigateToUrl`. Open-in-new-tab drops it. |
| Nav links | Navigate the primary app; the active item follows the primary URL. |

## Protecting the secondary app's state [agent-mode-protection]

The primary app can't change the secondary app's segment or `_s` through core. `PrimaryHistory` hides both from the router, the primary's `ScopedHistory` and its `kbnUrlStateStorage`, and re-formats every write with the current secondary location. The gaps are code paths that bypass core's history, and core covers them in three ways:

- **`_s` survives re-serialization.** Some code reads the full URL and re-serializes the query, such as `createKbnUrlControls` with its default `createBrowserHistory()`. Kibana's `encodeUriQuery` writes spaces as `+`, so `_s` is decoded with form-encoding rules. The formatter never writes a literal `+`.
- **Raw writes are repaired.** `history` doesn't hear `window.history.pushState`/`replaceState`. Where the Navigation API exists, core checks each entry change after `history` handles its own writes:
  - A raw write that drops `_s` from the open secondary app's path gets it back.
  - A raw write that drops the whole segment gets the open secondary app back, because closing it always goes through core. For example, `triggers_actions_ui` calls `replaceState` with a primary-only `createHref`.
- **Loads and back/forward are checked against a per-tab backstop.** `secondary_location_store.ts` keeps the secondary app's last location, and the keys of the history entries core wrote, in `sessionStorage`. Landing on an entry core didn't write, with the same secondary path but no `_s`, restores the last query. Entries core wrote are trusted, including ones where the secondary app removed its own query. A missing segment on load or back/forward is respected as closed.

The structural fix belongs in shared code, after the spike:

- Default `createKbnUrlControls` and `createKbnUrlTracker` to core's application history.
- Add a lint rule against `window.history.pushState`/`replaceState` in `public/` code.

## Secondary app API [agent-mode-secondary-api]

Types live in `@kbn/core-application-browser` (`secondary_app.ts`). Everything is marked `@experimental`.

```ts
// setup: opt in on the app registration
application.register({
  id: 'agent_builder',
  mount: (params) => unmount,
  secondary: { mount: (secondaryParams) => unmount },
});

// AppSecondaryMountParameters
{
  element, theme$,
  history,          // ScopedHistory over the app's route, like the primary mount's
  primaryApp$,      // { appId, path }, without the secondary segment
  close(),
  promote(),        // moves the secondary into the primary slot
}

// start: application.secondary (optional while experimental)
{ currentSecondaryApp$, getSecondaryAppIds(), open(appId, { path, replace, state }), close(), promote() }
```

- Secondary mounts are gated by an allowlist in core (`VALID_SECONDARY_APP_IDS`, currently `agent_builder`), the same pattern as `VALID_SIDEBAR_APP_IDS`. A secondary app is only available when its app is available to the current user.
- `currentAppId$` keeps reporting the primary app. Breadcrumbs, the app menu and `onAppLeave` stay with the primary and behave as they do today.
- `chrome.sidebar` still renders, to the right of the secondary slot.

### Why a separate secondary mount [agent-mode-secondary-mount]

The spike considered mounting an app's normal `mount()` in the secondary slot, and rejected it:

- **Global chrome APIs collide.** `setBreadcrumbs`, `docTitle`, the help extension, the app header and the execution context are singletons on `CoreStart`. Core can't tell which slot made a call, so a secondary app would overwrite the primary's breadcrumbs and title.
- **Per-app mount params are single-owner.** `onAppLeave` is keyed by app id, and `setHeaderActionMenu` fills one slot.
- **`currentAppId$` misleads the secondary.** Plugins that check "am I the current app" would see the primary while their own app runs in the secondary slot.

A separate mount makes the contract explicit, and lets the app leave out its chrome-calling code. The secondary's paths match the app's own routes, so `/app/{id}{path}` means the same thing in either slot and promoting the secondary is a URL rewrite.

## Agent Builder in the secondary slot [agent-mode-agent-builder]

Agent Builder's secondary mount (`secondary/mount_secondary.tsx`) renders its full app, `AgentBuilderRoutes`, on the secondary `ScopedHistory`. Its own navigation (`use_navigation.ts`) keeps calling `navigateToApp('agent_builder', { path })`, which core routes to the secondary slot.

In the secondary slot, the app leaves global chrome to the primary app. A `SecondarySlot` context (`secondary/secondary_slot_context.tsx`) tells it where it's rendering:

| Call | Where | In the secondary slot |
|---|---|---|
| `chrome.setBreadcrumbs` | `application/hooks/use_breadcrumbs.ts` | Skipped. |
| `chrome.docTitle.change` | `register.ts` | Only called by the primary mount. |
| `useExecutionContext` | `application/routes.tsx` | Skipped. |
| Internal markdown links | `use_markdown_link_click.tsx` | Navigate the primary app in place, resolved from the HTTP base path. |
| Agent Builder's own conversation list | `use_sidebar_collapsed.ts` | Starts collapsed, so the conversation fits the slot. |

`secondary/secondary_frame.tsx` adds the resume callout (see [Restoring app state](#agent-mode-restore)) above the app. The header AI button opens and closes the secondary app. `promote` and `close` stay on the mount params, but nothing in the slot calls them yet.

### Routing existing chat API calls [agent-mode-chat-api]

With the flag on, and Agent Builder available to the user, the chat API targets the secondary app instead of the sidebar. The routing lives in `agent_builder/public/plugin.tsx` and `secondary/secondary_chat.ts`. Calling plugins are unchanged.

| Call | With the secondary app |
|---|---|
| `setChatConfig` | Becomes the primary app's context: its attachments and browser tools reach the routed conversation. |
| `clearChatConfig` | Drops that context, but keeps the secondary app's own tools. |
| `openChat` | Opens the secondary app if it's closed. `conversationId` navigates it to that conversation; `initialMessage` starts a new one through location state. |
| `toggleChat` | Opens or closes the secondary app. The header AI button calls it. |
| `addAttachment`, `removeAttachment` | Go to the routed conversation. |

The routed conversation (`RoutedConversationsProvider`) only took attachments from router location state, so it now also reads `SecondaryChat.config$` and registers callbacks for attachments when it's in the secondary slot.

What doesn't map cleanly:

- **`sessionTag`, `agentId`, `newConversation`** from `setChatConfig` are ignored, because the primary app mounting shouldn't redirect the user's conversation. `openChat` still uses `agentId` and `newConversation` to pick the path.
- **`onClose`.** The secondary's close button closes the slot; consumer `onClose` callbacks aren't wired.
- **The header AI button's pressed state** still follows the sidebar app.

The secondary app also contributes a browser API tool, `navigate_primary_app` (`appId`, optional `path`), which calls `navigateToApp`. This is what lets the agent drive the primary app.

## Restoring app state from a conversation [agent-mode-restore]

A conversation records what the agent did, not where the app ended up, and most actions can't be replayed: `fill_form` and `click_element` target refs from snapshots that no longer exist. So restoring means taking checkpoints of app locations, not replaying actions.

- **Checkpoints are app-relative locations**, `{ appId, path }`, taken from `primaryApp$`. Browser URLs embed the two-app format, which can still change.
- **The activity log lists the agent's app navigations** (`navigate_to`, or this branch's `navigate_primary_app`), each with an Open action. Open navigates the primary app. From the full-screen Agent Builder app, the conversation follows into the secondary slot.
- **Each conversation remembers its last primary location** (`last_location_tracker.ts`). Reopening a conversation while somewhere else shows "This conversation left off in {app}" with a Return button. Nothing is recorded while that offer is open, so opening a conversation never overwrites where it left off. Apps rewrite their own URL as they load, so only moving to another app, returning, or dismissing ends the offer.
- **Spike limits:**
  - Last locations live in `localStorage`, so they're per browser. The conversation's `state` would make them follow the user.
  - A URL isn't always the full state. Discover's `_tab` points at session-only tab state, unsaved dashboard edits live in session storage, and relative time ranges such as `now-15m` drift.
  - Durable restores need the app's cooperation, for example the locator params apps already produce for Share links.

## Verification matrix [agent-mode-verification]

Verified on a local stateful dev server with an Observability solution space and Playwright, unless a row says otherwise. Remounts were checked by tagging each app's mounted DOM node and confirming the tag survived.

| Check | Result |
|---|---|
| The header AI button opens Agent Builder in the secondary slot; Dashboards doesn't remount and keeps its hash state | Pass |
| Deep link reload into a two-app URL restores both apps | Pass |
| Navigating inside Agent Builder (Skills) changes only the secondary segment and `_s`; Dashboards doesn't remount | Pass |
| Agent Builder's `kbnUrlStateStorage` state (`skillId`) goes into `_s`, not the primary's query or hash | Pass |
| Side nav navigation to Discover keeps the secondary app mounted at its path; the nav highlights Discover | Pass |
| Back returns to Dashboards with the secondary app unchanged | Pass |
| The secondary panel matches the application panel's radius, shadow, top, height and 8 px gaps | Pass |
| Keyboard resize through the shared `PanelResizeHandle` changes and persists the width | Pass |
| Close drops the segment and keeps the primary app's URL; the primary doesn't remount | Pass |
| `promote` moves Agent Builder to the primary slot | Pass (verified before the slot toolbar was removed) |
| The document title stays the primary app's while Agent Builder is the secondary | Pass |
| Composes with the Spaces prefix (`/s/other/app/discover/app/agent_builder/…`) | Pass |
| A raw `replaceState` that strips `_s` gets it back (Chromium, Navigation API) | Pass |
| A raw `replaceState` that drops the segment gets the open secondary app back, and keeps the raw write's primary change | Pass |
| Loading the same secondary path without `_s` in the same tab restores the last query | Pass |
| `_s` survives `encodeUriQuery` re-serialization; entries core wrote without a query stay that way on back | Pass (unit tests) |
| `navigateToApp`, `navigateToUrl` with plain and two-app URLs, and `getUrlForApp` | Pass (integration tests) |
| `navigateToApp('agent_builder')` and `getUrlForApp('agent_builder')` target the open secondary app | Pass (integration tests) |
| The same app in both slots collapses to the primary | Pass (unit tests) |
| `setChatConfig` browser tools and attachments, and `addAttachment`/`removeAttachment`, reach the routed conversation | Pass (unit tests); not exercised with a live caller |
| Agent-driven navigation with `navigate_primary_app`, activity log Open, resume callout | Not re-verified; needs a live model |

## Primary-app audit [agent-mode-audit]

Primary apps that read `window.location` see the secondary segment *after* their own path. Prefix checks (`anonymousPaths.isAnonymous`, the `/s/{space}` match, `pathname.includes('/app/{primary}')`) are unaffected. These aren't, and stay as spike limits:

| Code | Problem |
|---|---|
| `ingest_pipelines/…/normalize_pipeline_name_from_params.ts` | `pathname.endsWith(name)` and `pathname.split('/').pop()` read the secondary's last segment as the pipeline name. |
| `canvas/…/use_canvas_api.tsx` `getCurrentPath` | Strips `getUrlForApp(CANVAS_APP)` from the pathname. That URL now carries the secondary segment, so nothing is stripped. |
| `console/…/load_from.ts` | Rebuilds the URL from the pathname and the hash's query, dropping `_s` for hash URLs, and writes it with `window.history.pushState`. |
| `maps/…/map_app.tsx` | Execution context `url` includes the secondary segment; cosmetic. |

Writes that bypass core's history (`window.history.pushState`/`replaceState`, and the `createBrowserHistory()` default in `createKbnUrlControls`) don't notify core's history listeners. That's already true for the app router today. `createKbnUrlControls` only rewrites the query and hash, so the segment and `_s` survive.

## History of the spike [agent-mode-history]

The first iteration modelled this as "agent mode": a privileged **host** (Agent Builder) alongside a **hosted** app, with `registerHost`, `hostState$` and `navigateHostedApp`. It compared three URL shapes:

- **A host-owned route**, `/app/{host}{hostPath}/app/{app}…`. No server change, but the host's own pages needed a per-tab marker to stay in host mode.
- **A Spaces-style prefix**, `/h/{host}{hostPath}{appPath}`, which needed the server to strip the prefix in `onRequest`.
- **Generic slots**, `/app/{hostId}/1/{host}/2/{app}/3/{sidebar}`, not prototyped: each extra routed app needs its own history, and per-slot owners for `currentAppId$`, `onAppLeave` and chrome state.

It also had two placements (`outer`, full height left of the side nav, and `inner`, between the side nav and the app), selectable in the URL.

The current design keeps the first iteration's history layer, with three changes: the active app comes first in the URL, there's no host role, and there's one placement. Both URL shapes and the server change are gone.

## Risks and open questions [agent-mode-risks]

- **Links opened in a new tab** open one app alone, except `getUrlForApp` URLs. Router links can't carry the other app, because `createHref` must stay in its own slot's URL space. Raw `href`s would need a two-app-aware `http.basePath` (a page-static value today) or locator changes.
- **Secondary-owned overlays** close on primary app changes (`core_system.ts`). A secondary app would need an exemption.
- **Primary paths must not contain `/app/{secondaryId}`**, because that's where core splits the URL. Only allowlisted apps can be secondaries, which keeps this narrow.
- **`_s` is reserved** in the primary app's query.
- **Raw writes are only caught where the Navigation API exists** (Chromium-based browsers today). Elsewhere, a stripped `_s` comes back on the next load, back/forward, or core write.
- **The `sessionStorage` backstop is per tab.** Pasting a link for the same secondary path without `_s` into a tab that had a query restores that query.
- **URL length.** Both apps' paths, and the primary app's state (Discover's `_a`, for example), live in one URL.
- **Analytics** sees the browser URL, including the secondary segment, which is probably desirable but should be confirmed with the analytics owners.
- **Full-page layouts in a narrow slot.** Agent Builder's tools, skills, agents and connectors pages use `KibanaPageTemplate`, which assumes the full application area.
- **Usage collection.** `TrackApplicationView` in the secondary app reports views under the secondary app's id.
- **Public API shape.** `application.secondary` is optional on `ApplicationStart`, so that hand-rolled test doubles keep compiling. A real API should decide whether the secondary slot is a core concept or a chrome concept.
- **UX questions for the next round:**
  - Should the secondary slot be dismissible separately from the sidebar?
  - Where should the conversation title and agent identity live in a narrow slot?
  - What does "agent opened X" look like inside the conversation itself?
