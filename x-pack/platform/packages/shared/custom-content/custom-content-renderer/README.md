# @kbn/custom-content-renderer

The browser render path for custom content panels: fetch the ES|QL rows, fill the Liquid template,
sanitize the result, inject the theme tokens, and show it in a sandboxed iframe.

It lives in its own package because it is consumed by more than one host — the dashboard embeddable
in the `customContent` plugin, and (soon) the Agent Builder visualization attachment, which renders
the same content inline in chat. Services arrive as an explicit `CustomContentRendererServices` prop
rather than through a plugin-scoped singleton, so neither host has to be the owner of the other.

It is deliberately separate from `@kbn/custom-content-common`: that package is `shared-common` and is
imported by server code, while everything here is browser-only React (EUI, Emotion, DOMPurify,
liquidjs).

## Fetching several queries

`fetchEsqlDatasets` runs a panel's queries in parallel. Given `onPartial`, it calls it with the first
query's rows when that query returns before the others (their datasets are marked `loading`). `useCustomContentHtml` passes it only for a template that reads `queries[n].loading` for
every query after the first that it reads (`hasLoadingStates`); any other template is rendered once,
as before, so a section with no loading state never shows an empty result as if it were real.
It passes it only while the panel shows nothing yet: a refetch, such as a new time range, keeps the
current render until every query has returned.

## Interactions

A host can pass `onInteraction` to let a click on the content ask for an action (today, adding a
filter). `interactions.ts` is the reading half: it validates the `data-cc-*` attributes of the clicked
element against the columns the queries returned, and nothing else reaches the host. A filter also
carries the queries that returned the column, with its type in each, so the host can tell a field
from a column the query computes.

The frame is same-origin so the component can listen to it, and has no scripts (see
`CUSTOM_CONTENT_IFRAME_SANDBOX_WITH_SAME_ORIGIN`), but only for a panel whose template has an element with
`data-cc-action`. A host that does not listen, or a panel with nothing to click, gets
`CUSTOM_CONTENT_IFRAME_SANDBOX_TOP_NAV_ONLY`. The attributes are scoped with a random token for each
panel (`scopeInteractionAttributes`), so only what the author wrote can be read as an interaction.
The plugin's README describes the contract and how to add an action.

