# @kbn/presentation-panel-message

`PanelMessage` is the shared message for dashboard panel states: errors, warnings, and expected states such as "No results found". Use it so every panel state has the same title, body, and action layout.

```tsx
import { PanelMessage } from '@kbn/presentation-panel-message';

<PanelMessage
  severity="error"
  title="Panel query can't run"
  body="The query saved with this panel has an error. Edit the visualization to fix it."
  primaryAction={canEdit ? { label: 'Edit visualization', onClick: onEdit } : undefined}
  onViewDetails={openInInspector}
/>;
```

## Copy rules

- **Title**: what happened, in plain words. Sentence case, no end period, about 5 words.
- **Body**: what to do next. Add why only when the title does not already say it. Two short sentences at most. Pass inline content, not a paragraph element.
- **Primary action**: one button that starts the fix. Only pass it when the user has permission for it.
- **Secondary actions**: rendered as links at the end of the body. Use `onViewDetails` for the standard "View details" link that reveals the raw Elasticsearch error.
- Use "panel" for the panel, and "visualization" only in the edit action. Use "data view" for DSL and "data source" for ES|QL. Never say "Unexpected error" for an expected state.

## Severity

- `error`: the panel is broken and will not recover on its own.
- `warning`: the panel cannot show data right now, but the cause is environmental or temporary.
- `info`: an expected state, not a failure. Info states usually pass their own `icon`.

The default icon for each severity is labelled for screen readers ("Error", "Warning", "Information"). A custom `icon` replaces it, so give that icon an accessible name if it carries meaning, or hide it with `aria-hidden` if it is decorative.

## Test subjects

Set `data-test-subj` on the message only. Its actions get subjects derived from it:

- `{subject}-primaryAction`: the primary action button, whatever it does.
- `{subject}-secondaryAction`: every secondary action link. Tests pick one by its text.
- `{subject}-viewDetails`: the "View details" link.

## Actions that navigate

Set `href` on an action that goes to another page. Kibana handles a plain click on a link to an app in the current space, such as one built with `application.getUrlForApp`, without reloading the page. Modified clicks such as Cmd+click open it in a new tab:

```tsx
secondaryActions={[{ label: 'Edit settings', href: settingsHref }]}
```

Add `onClick` only when the click needs to do more than follow the link, such as navigating with a locator. A plain click then runs `onClick` instead of following `href`, and modified clicks still open `href` in a new tab:

```tsx
primaryAction={{
  label: 'Open in Discover',
  href: discoverLocator.getRedirectUrl(params),
  onClick: () => discoverLocator.navigate(params),
}}
```

## Translations

`PanelMessage` must render inside an `I18nProvider`, which Kibana applications already provide. Links are appended to the body through a translated message, so translators control the spacing and punctuation around them.

## Storybook

The stories are part of the `presentation` Storybook, under **Panel message**:

```sh
pnpm storybook presentation
```

- **All states**: every panel state from the design, in the same order and numbering.
- **Playground**: one message inside a panel-sized frame, with a control for every property and for the panel size.
