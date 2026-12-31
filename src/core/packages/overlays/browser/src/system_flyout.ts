/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OverlayRef } from '@kbn/core-mount-utils-browser';
import type { EuiFlyoutProps } from '@elastic/eui';
import type { FlyoutTemplateProps, FlyoutTemplateRef } from '@kbn/flyout-template';
import type { OverlayFlyoutOpenOptions } from './flyout/types';

/**
 * Options for opening a system flyout.
 *
 * @deprecated Use {@link OverlayFlyoutTemplateOpenOptions} with `openFlyoutTemplate` instead.
 */
export type OverlaySystemFlyoutOpenOptions = Omit<
  OverlayFlyoutOpenOptions,
  'session' | 'onClose'
> & {
  /**
   * Control the flyout session behavior. See {@link EuiFlyoutProps.session}
   * @default "start"
   */
  session?: EuiFlyoutProps['session'];
  /**
   * Title for the flyout (for flyout system managed history).
   */
  title?: string;
  /**
   * Props for the flyout menu.
   * If `title` is provided here, it takes precedence over the top-level `title`.
   */
  flyoutMenuProps?: EuiFlyoutProps['flyoutMenuProps'];
  /**
   * Notifies that the flyout was dismissed. The returned {@link OverlayRef} is closed
   * afterwards, without waiting on the handler.
   */
  onClose?: () => void;
  /**
   * Fires with the new pixel width when the user finishes resizing a `resizable` flyout. Use it to
   * persist the width and reopen the flyout at that size (as a numeric `size`).
   */
  onResize?: (width: number) => void;
  /**
   * The size the flyout resets back to when `resetSize` is called on {@link SystemFlyoutSizeContext}.
   * Defaults to `size`. Set this to the flyout's default named size when opening at a persisted
   * pixel width, so a reset can return to the default.
   */
  defaultSize?: EuiFlyoutProps['size'];
  /**
   * Mount the flyout with React 18 `createRoot` instead of legacy `ReactDOM.render`.
   * @default false
   */
  concurrentRoot?: boolean;
};

/**
 * Reference to an opened system flyout. Adds the ability to retitle it after open.
 */
export interface OverlaySystemFlyoutRef extends OverlayRef {
  /**
   * Replaces the flyout's title (also its label in the flyout manager history menu).
   * Ignored when the flyout was opened with `flyoutMenuProps.title`, which takes precedence.
   *
   * WARNING: EUI captures the title when the flyout registers with the flyout manager, so a title
   * change re-registers it. For a foreground main flyout that closes every session in its history
   * group (and their children), not just this one. Only call this when the flyout is alone in its
   * history group and has no child.
   */
  setTitle(title: string): void;
}

/**
 * APIs to open and manage fly-out dialogs.
 *
 * @deprecated Use {@link OverlayFlyoutTemplateStart} via `openFlyoutTemplate` instead.
 * @public
 */
export interface OverlaySystemFlyoutStart {
  /**
   * Opens a flyout panel with given React element inside. Calling `open` for multiple flyouts allows history navigation.
   * You can use `close()` on the returned FlyoutRef to close the flyout.
   *
   * @param content React.ReactElement - Renders the content inside a flyout panel
   * @param options {@link EuiFlyoutProps} - options for the flyout
   * @return {@link OverlayRef} A reference to the opened flyout panel.
   *
   * @deprecated Use `openFlyoutTemplate` instead.
   */
  open(
    content: React.ReactElement,
    options?: OverlaySystemFlyoutOpenOptions
  ): OverlaySystemFlyoutRef;
}

/**
 * Options for `openFlyoutTemplate`.
 *
 * Intentionally derived from {@link FlyoutTemplateProps} (minus `children` and
 * `onClose`). This service wraps `FlyoutTemplate`, so the Core public options
 * type tracks the template contract: adding, removing, or renaming a template
 * root prop changes this API even when the Core package is not in the diff.
 * Breaking changes to `FlyoutTemplateProps` are breaking changes to
 * `core.overlays.openFlyoutTemplate`.
 *
 * `onClose` is re-declared here as an optional listener that runs just before
 * the returned {@link OverlayRef} is closed. The dismiss handler passed into
 * the content component is supplied by the opener.
 *
 * `ref` is declared here as an option, because the content component cannot reach the
 * flyout's element: the flyout is rendered around it.
 *
 * @public
 */
export type OverlayFlyoutTemplateOpenOptions = Omit<FlyoutTemplateProps, 'children' | 'onClose'> & {
  /**
   * Called when the flyout is dismissed, just before the returned {@link OverlayRef} is closed.
   */
  onClose?: () => void;
  /**
   * A React ref that receives the flyout's DOM element, for example to move focus into a push
   * flyout when it opens. It is set once the flyout mounts, which is after `open` returns.
   *
   * This is separate from the {@link OverlayRef} that `open` returns: that one controls the
   * flyout's lifecycle (`close()`, `onClose`) and gives no access to the element.
   *
   * EUI can call a callback ref again whenever the flyout re-renders, so a callback ref has to
   * be idempotent.
   */
  ref?: FlyoutTemplateRef;
  /**
   * Mount the flyout with React 18 `createRoot` instead of legacy `ReactDOM.render`.
   * @default false
   */
  concurrentRoot?: boolean;
};

/**
 * Props handed to the content of a `FlyoutTemplate`-based flyout.
 *
 * @public
 */
export interface OverlayFlyoutTemplateContentProps {
  /**
   * Dismisses the flyout: runs `options.onClose`, then closes the returned {@link OverlayRef}.
   *
   * Pass it to the `FlyoutTemplate` element's `onClose`. Wrapping it to add behaviour is fine;
   * declining to call it does not keep the flyout open, because the flyout manager routes
   * history navigation and cascade closes through that same prop and has already dropped the
   * flyout by then. The template tears down either way.
   */
  onClose: () => void;
}

/**
 * A component rendering a `FlyoutTemplate` and its zones.
 *
 * It is a real React boundary, so it may use hooks, load its own data, and re-render as that
 * data arrives, and nothing inside it is evaluated until the flyout mounts. The
 * `FlyoutTemplate` it renders takes no root props other than `onClose` — the rest come from
 * {@link OverlayFlyoutTemplateOpenOptions}.
 *
 * @public
 */
export type OverlayFlyoutTemplateContent = React.ComponentType<OverlayFlyoutTemplateContentProps>;

/**
 * APIs to open and manage `FlyoutTemplate`-based fly-out dialogs.
 *
 * @public
 */
export interface OverlayFlyoutTemplateStart {
  /**
   * Opens a flyout panel rendered as a `FlyoutTemplate`. Calling `open` for multiple flyouts
   * allows history navigation. You can use `close()` on the returned FlyoutRef to close the
   * flyout.
   *
   * @param options {@link OverlayFlyoutTemplateOpenOptions} - the template's props
   * @param content {@link OverlayFlyoutTemplateContent} - the component rendering the template
   * @return {@link OverlayRef} A lifecycle reference to the opened flyout panel: it closes the
   * flyout and reports when it closed, and does not expose the flyout's element. For the element,
   * pass `ref` in the options.
   */
  open(
    options: OverlayFlyoutTemplateOpenOptions,
    content: OverlayFlyoutTemplateContent
  ): OverlayRef;
}
