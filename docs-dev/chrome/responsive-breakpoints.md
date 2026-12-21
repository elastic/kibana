---
navigation_title: "Responsive breakpoints"
description: "When to use EUI container-aware breakpoints versus browser viewport checks in Kibana UI code."
---

# Responsive breakpoints

Kibana's application area (`#app-main-container`) sits inside a chrome grid alongside the side navigation, optional right-hand sidebars, and push flyouts. Opening any of those chrome panels narrows `#app-main-container` while the browser window stays the same width.

When `#app-main-container` is wrapped in EUI's `<EuiBreakpointContainer>` (with nested React roots bridged through `KibanaEuiProvider`), EUI breakpoint mixins and hooks measure `#app-main-container` inside the app area and keep measuring the browser viewport outside it (chrome header, navigation, sidebars, and `EuiPortal` overlays mounted on `document.body`).

Raw width `@media` rules, `window.innerWidth` reads, and width-based `window.matchMedia()` calls always measure the browser window. Mixing them with EUI breakpoints causes pages to apply desktop styles while surrounding EUI components have already switched to a narrower breakpoint.

## Use EUI breakpoints and container queries in app UI

| Need | Recommended API |
| --- | --- |
| Responsive Emotion styles at EUI breakpoints | `euiBreakpoint`, `euiMinBreakpoint`, `euiMaxBreakpoint`, or `useEuiBreakpoint`, `useEuiMinBreakpoint`, `useEuiMaxBreakpoint` |
| Component-local reflow without breakpoints | Intrinsic CSS layout (`flex-wrap`, `repeat(auto-fit, minmax(...))`) |
| Conditional rendering or JS layout branching | `useCurrentEuiBreakpoint`, `useIsWithinBreakpoints`, `useIsWithinMinBreakpoint`, `useIsWithinMaxBreakpoint`, `<EuiShowFor>`, `<EuiHideFor>` |
| Exact rendered width of a specific panel or chart | `ResizeObserver` on a ref to that element |
| Flyout push vs. overlay threshold | `EuiFlyout` `pushMinBreakpoint` prop |

### Emotion CSS mixins

Pass the full object returned by `useEuiTheme()` to EUI's breakpoint mixins (or call the `useEui*Breakpoint` hooks directly) so EUI can read `breakpointContainer` from theme context and emit `@container` rules inside `#app-main-container`.

```tsx
import { css } from '@emotion/react';
import { euiMaxBreakpoint, useEuiTheme } from '@elastic/eui';

const MyPanel = () => {
  const euiThemeContext = useEuiTheme();

  const layoutCss = css({
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    [euiMaxBreakpoint(euiThemeContext, 'm')]: {
      gridTemplateColumns: '1fr',
    },
  });

  return <div css={layoutCss}>...</div>;
};
```

Avoid passing a hand-constructed `{ euiTheme }` object that strips `breakpointContainer` from `useEuiTheme()`.

Avoid adding `container-type: inline-size` to arbitrary components as a replacement for `@media`. Inline-size and layout containment create a new stacking context, trap `position: fixed` descendants, and can collapse intrinsic widths (`fit-content` or unsized flex items). Use EUI breakpoint mixins (which query `#app-main-container`'s existing container) or intrinsic flex/grid wrapping instead.

### React hooks and visibility helpers

```tsx
import { EuiHideFor, useIsWithinMaxBreakpoint } from '@elastic/eui';

const MyToolbar = () => {
  const isCompact = useIsWithinMaxBreakpoint('m');

  return (
    <>
      <EuiHideFor sizes={['xs', 's']}>...</EuiHideFor>
      {isCompact ? <CompactControls /> : <FullControls />}
    </>
  );
};
```

For push flyouts, pass `pushMinBreakpoint` to `EuiFlyout` instead of toggling `type` from a container-scoped breakpoint hook. Because opening a push flyout adds inline padding to `#app-main-container`, toggling `type` from `#app-main-container` width can oscillate between push and overlay modes.

## When viewport checks are appropriate

Viewport queries remain the right tool in a few specific situations.

- **Chrome shell outside `#app-main-container`**. Top header, side navigation, and sidebar layout or auto-collapse logic legitimately depend on the browser window width. Core chrome packages (`src/core/packages/chrome/**`, `@kbn/ui-chrome-layout`, `@kbn/ui-side-navigation`, `@kbn/ui-app-header`, and `@kbn/ui-app-menu`) are excluded from the lint rule.
- **Portaled overlays mounted on `document.body`**. Clamping a fixed-position popover, tooltip, or context menu to the visible screen bounds requires viewport coordinates (`window.innerWidth` and `getBoundingClientRect()`). Keep in mind that breakpoint styles computed inside `#app-main-container` and forwarded into an `EuiPortal` on `document.body` will not match `@container` rules from `#app-main-container`.
- **Non-width media queries**. Queries such as `@media print`, `prefers-reduced-motion`, `prefers-color-scheme`, `forced-colors`, `hover`, `pointer`, and height queries (`max-height` / `min-height`) are unaffected and allowed.
- **Viewport telemetry and diagnostics**. Analytics or screenshot tooling that explicitly records browser viewport dimensions.

## Lint rule and targeted suppressions

The `@kbn/chrome/no_viewport_width_breakpoints` oxlint rule warns on raw width `@media` queries, `window.innerWidth` reads, and width-based `matchMedia()` calls in browser UI files.

When app UI code intentionally depends on the browser viewport width (for example, clamping a portaled overlay to the screen edge, styling a portal mounted on `document.body`, or recording viewport telemetry), disable the rule on that specific line with a clear reason.

```ts
// eslint-disable-next-line @kbn/chrome/no_viewport_width_breakpoints -- clamp portaled context menu to browser viewport
const maxX = window.innerWidth - menuRect.width - MARGIN;
```

```ts
const portaledOverlayCss = css({
  // eslint-disable-next-line @kbn/chrome/no_viewport_width_breakpoints -- mounted in EuiPortal on document.body, outside #app-main-container
  '@media (max-width: 768px)': {
    maxInlineSize: 'calc(100vw - 32px)',
  },
});
```
