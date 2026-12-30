# @kbn/core-overlays-browser

Use `coreStart.overlays` to show a banner, modal or flyout outside your app's React tree. For a yes/no decision, `openConfirm` resolves to a boolean. For a custom modal, `openModal` returns an `OverlayRef` you can close. Keep the ID returned by [banners](src/banners/types.ts) to remove a banner; replacing it gives you a new ID.

## Choosing a flyout

Use `openFlyoutTemplate(options, Content)` for new flyouts. It starts an EUI Flyout Manager session by default, with history and cascade closes. It replaces the deprecated `openSystemFlyout`.

Use `openFlyout` to **intercept dismissal through EUI**. Its [dismiss handler](src/flyout/flyout_service.tsx) receives the `OverlayRef` and replaces the default close. Call `flyout.close()` only when it's safe to leave, as the [Data View Field Editor](/src/platform/plugins/shared/data_view_field_editor/public/open_editor.tsx) does for unsaved changes. App changes, replacement by another `openFlyout` and direct calls to `close()` bypass the handler. Guard app navigation separately.

This flyout uses `session="never"`. Give it an accessible name with `aria-labelledby` or `aria-label`. For React content, wrap `EuiFlyoutHeader`, `EuiFlyoutBody` and an optional `EuiFlyoutFooter` in a `MountPoint` with [`toMountPoint`](/src/platform/packages/shared/react/kibana_mount/to_mount_point.tsx) from `@kbn/react-kibana-mount`.

With [managed flyouts](src/flyout/system_flyout_service.tsx), `options.onClose` takes no arguments and the flyout closes without waiting for its result. By the time the handler runs for a close button, history navigation or cascade close, EUI has already removed the flyout. Wrapping the content's `onClose` and declining to call it won't prevent dismissal either. A [before-close guard](https://github.com/elastic/kibana/issues/290414) would need support from EUI.

## Opening a managed flyout

Add `@kbn/flyout-template` to `kbn_references` and import `FlyoutTemplate` from it. See the [alert details example](/src/platform/packages/shared/shared-ux/flyout/template/README.md#opening-a-flyout-imperatively) for how to compose its zones.

```tsx
import type { OverlayFlyoutTemplateContentProps } from '@kbn/core-overlays-browser';
import { FlyoutTemplate } from '@kbn/flyout-template';

const DetailsFlyout = ({ onClose }: OverlayFlyoutTemplateContentProps) => (
  <FlyoutTemplate onClose={onClose}>
    <FlyoutTemplate.Header title="Details" />
    <FlyoutTemplate.Body>Nothing to load.</FlyoutTemplate.Body>
  </FlyoutTemplate>
);

const flyout = coreStart.overlays.openFlyoutTemplate(
  { size: 'm', flyoutMenuProps: { title: 'Details' } },
  DetailsFlyout
);
```

- **Options:** Set `flyoutMenuProps.title` up front. The header mounts too late to name the history entry. Without a title EUI shows “Unknown Flyout” and Kibana warns in development.
- **Content:** Pass a component, not an element, even for static content. It can use hooks and load data when it mounts. Forward the supplied `onClose` to `FlyoutTemplate`. Nested controls can use `useFlyoutClose` from the same package.
- **Root props:** Set them in the options. Apart from `onClose` and tab props, the managed template ignores root props on the content and warns in development. Content can override tab defaults. If the flyout's size or other frame props depend on data the content loads, render `FlyoutTemplate` directly in your React tree.

The returned [OverlayRef](/src/core/packages/mount-utils/browser/src/overlay_ref.ts) controls the lifecycle, not the DOM. Use `close()` to dismiss the flyout and its `onClose` promise to clean up however it closed. [Core](/src/core/packages/root/browser-internal/src/core_system.ts) closes both kinds of flyout when the app changes.

To focus or measure a managed flyout, pass a React `ref` in the options, not on the content's template. It receives the element after mount. Make callback refs idempotent because EUI can call them again on re-render.

To opt into React 18 `createRoot`, pass `concurrentRoot: true` to `openFlyoutTemplate` or `openSystemFlyout`, or `{ concurrent: true }` as the third argument to `toMountPoint` for `openFlyout`. These options default to `false`. Concurrent rendering is asynchronous, so wait for the content in tests.
