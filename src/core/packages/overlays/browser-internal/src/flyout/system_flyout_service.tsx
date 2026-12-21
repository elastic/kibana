/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { flushSync, render } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { v4 as uuidV4 } from 'uuid';

import type { EuiFlyoutMenuProps, EuiFlyoutProps } from '@elastic/eui';
import { EuiFlyout, getFlyoutManagerStore } from '@elastic/eui';
import type { AnalyticsServiceStart } from '@kbn/core-analytics-browser';
import type { I18nStart } from '@kbn/core-i18n-browser';
import type { OverlayRef } from '@kbn/core-mount-utils-browser';
import type {
  OverlayFlyoutTemplateContent,
  OverlayFlyoutTemplateOpenOptions,
  OverlaySystemFlyoutOpenOptions,
  OverlaySystemFlyoutStart,
  OverlayFlyoutTemplateStart,
  SystemFlyoutSize,
  SystemFlyoutType,
} from '@kbn/core-overlays-browser';
import { SystemFlyoutSizeContext, SystemFlyoutTypeContext } from '@kbn/core-overlays-browser';
import type { ThemeServiceStart } from '@kbn/core-theme-browser';
import type { UserProfileService } from '@kbn/core-user-profile-browser';
import { KibanaRenderContextProvider } from '@kbn/react-kibana-context-render';
import { FlyoutTemplateManagedProvider } from '@kbn/flyout-template';
import type { FlyoutTemplateManaged } from '@kbn/flyout-template';
import { SystemFlyoutRef } from './system_flyout_ref';
import { FlyoutMountGuard } from './flyout_mount_guard';

interface SystemFlyoutControllerRenderState {
  type: SystemFlyoutType;
  size: SystemFlyoutSize;
  /** Resize handler to pass to `EuiFlyout`; keeps state in sync and forwards to the consumer. */
  onResize: (width: number) => void;
}

interface SystemFlyoutControllerProps {
  /** The `type` open option, used to seed the reactive push/overlay state. */
  initialType: SystemFlyoutType | undefined;
  /** The `size` open option, used to seed the reactive size state. */
  initialSize: SystemFlyoutSize;
  /** The size `resetSize` returns the flyout to (the caller's default named size). */
  resetSizeTarget: SystemFlyoutSize;
  /** The consumer's resize handler (e.g. to persist the width). */
  onResize: OverlaySystemFlyoutOpenOptions['onResize'];
  /**
   * Render-prop receiving the current (reactive) type/size and a resize handler, so the enclosing
   * `EuiFlyout` markup only needs to thread them through.
   */
  children: (state: SystemFlyoutControllerRenderState) => React.ReactNode;
}

/**
 * The `size` value `resetSize` pins the flyout to (synchronously) before restoring
 * `resetSizeTarget`. EUI only re-seeds its width when the `size` prop changes, so this pinned value
 * must differ from the target or the change back to it wouldn't register. A named target (e.g.
 * `'m'`) never equals the dragged pixel width (a number), but `defaultSize` is `@public` and may be
 * numeric — a consumer could pass a number equal to the dragged width. In that case, use an
 * equivalent `${n}px` string: it renders the same width but is a distinct prop value, so the re-seed
 * still fires. The returned value is always `!== resetSizeTarget`.
 */
export const resolveResetPinnedWidth = (
  resizedWidth: number,
  resetSizeTarget: SystemFlyoutSize
): SystemFlyoutSize => (resizedWidth === resetSizeTarget ? `${resizedWidth}px` : resizedWidth);

/**
 * Owns the reactive push/overlay `type` and `size` of a system flyout and exposes them via
 * {@link SystemFlyoutTypeContext} / {@link SystemFlyoutSizeContext}. Because the state lives here —
 * above the `EuiFlyout` — content rendered inside the flyout can switch push/overlay or reset the
 * size and have the live flyout re-render, rather than the change only applying on the next open.
 *
 * `size` tracks the live resized width (via `onResize`) so that a later `resetSize` always changes
 * the `size` prop, forcing EUI to snap back to the default.
 */
const SystemFlyoutController: React.FC<SystemFlyoutControllerProps> = ({
  initialType,
  initialSize,
  resetSizeTarget,
  onResize,
  children,
}) => {
  const [type, setType] = React.useState<SystemFlyoutType>(initialType ?? 'overlay');
  const [size, setSize] = React.useState<SystemFlyoutSize>(initialSize);
  // The latest user-resized width, tracked in a ref so resizing does NOT re-render with a new
  // `size` prop — a managed flyout re-registers and replays its opening animation whenever `size`
  // changes, which would flicker on every resize.
  const resizedWidthRef = React.useRef<number | null>(null);
  const sizeRef = React.useRef<SystemFlyoutSize>(size);
  sizeRef.current = size;

  const typeValue = React.useMemo(() => ({ type, setType }), [type]);

  const resetSize = React.useCallback(() => {
    // Changing `size` re-seeds the flyout. If the prop already equals the reset target (the flyout
    // was dragged away from its default this session), EUI wouldn't re-seed — so first pin the prop
    // to a value distinct from the target (synchronously, before paint), so the change back to the
    // target registers. See {@link resolveResetPinnedWidth}.
    const resizedWidth = resizedWidthRef.current;
    if (sizeRef.current === resetSizeTarget && resizedWidth != null) {
      flushSync(() => setSize(resolveResetPinnedWidth(resizedWidth, resetSizeTarget)));
    }
    setSize(resetSizeTarget);
    resizedWidthRef.current = null;
  }, [resetSizeTarget]);

  const sizeValue = React.useMemo(() => ({ size, resetSize }), [size, resetSize]);

  const handleResize = React.useCallback(
    (width: number) => {
      // Record the width and forward it to the consumer (to persist). Do NOT call `setSize` here,
      // or the managed flyout would re-register and replay its opening animation on every resize.
      resizedWidthRef.current = width;
      onResize?.(width);
    },
    [onResize]
  );

  return (
    <SystemFlyoutTypeContext.Provider value={typeValue}>
      <SystemFlyoutSizeContext.Provider value={sizeValue}>
        {children({ type, size, onResize: handleResize })}
      </SystemFlyoutSizeContext.Provider>
    </SystemFlyoutTypeContext.Provider>
  );
};

interface SystemFlyoutStartDeps {
  analytics: AnalyticsServiceStart;
  i18n: I18nStart;
  theme: ThemeServiceStart;
  userProfile: UserProfileService;
  targetDomElement: Element;
}

/**
 * Combined internal start contract. The public `OverlaySystemFlyoutStart` and
 * `OverlayFlyoutTemplateStart` types are kept separate (and each `open`-only) so that
 * `OverlayStart` exposes each under its own distinct method name; `start()` returns both.
 */
interface SystemFlyoutServiceStart {
  open: OverlaySystemFlyoutStart['open'];
  openTemplate: OverlayFlyoutTemplateStart['open'];
}

/** Shared plumbing needed by both `open` and `openTemplate` to build a managed flyout. */
interface ManagedFlyout {
  flyoutRef: SystemFlyoutRef;
  /** The id the rendered flyout must carry for the cascade-close subscription to match it. */
  flyoutElementId?: string;
  /** Wraps the consumer's `onClose`, then always closes the ref. Pass as the rendered element's `onClose`. */
  onCloseFlyout: () => void;
  /** Mounts the flyout element into the container via `createRoot` or legacy `ReactDOM.render`. */
  renderFlyout: (element: React.ReactElement) => void;
}

/**
 * Service for managing system flyouts that integrate with the EUI Flyout Manager.
 * Supports non-React contexts while preserving React context and EUI Flyout System features.
 */
export class SystemFlyoutService {
  private targetDomElement: Element | null = null;
  private activeFlyouts = new Map<string, SystemFlyoutRef>();

  /**
   * Container creation, ref/bookkeeping, the `onClose` wrapper, and the `session: 'inherit'`
   * cascade-close subscription — everything `open` and `openTemplate` share except the
   * rendered element itself.
   *
   * `session` is read (not consumed) by both callers: `open` destructures it out of its
   * options and forwards it to `EuiFlyout` explicitly, while `openTemplate` leaves it on
   * the descriptor spread so `FlyoutTemplate` applies its own `session = 'start'` default
   * and forwards it down. Only this method's own default (also `'start'`) is used to decide
   * whether to subscribe to `CLOSE_SESSION`.
   */
  private createManagedFlyout({
    session = 'start',
    id,
    onClose,
    concurrentRoot = false,
  }: {
    session?: EuiFlyoutProps['session'];
    id?: string;
    onClose?: () => void;
    concurrentRoot?: boolean;
  }): ManagedFlyout {
    const flyoutId = `system-flyout-${uuidV4()}`;

    // Create a container for this flyout within the main React tree
    const flyoutContainer = document.createElement('div');
    flyoutContainer.setAttribute('data-system-flyout', flyoutId);
    this.targetDomElement!.appendChild(flyoutContainer);

    const root = concurrentRoot ? createRoot(flyoutContainer) : undefined;
    const flyoutRef = new SystemFlyoutRef(flyoutContainer, root);
    const renderFlyout = (element: React.ReactElement) => {
      if (root) {
        root.render(element);
      } else {
        render(element, flyoutContainer);
      }
    };
    this.activeFlyouts.set(flyoutId, flyoutRef);

    // Handle close events
    flyoutRef.onClose.then(() => {
      this.activeFlyouts.delete(flyoutId);
    });

    // Idempotent: the flyout template composes this into the element's own `onClose`, so a
    // content handler that forwards the prop reaches it twice. `options.onClose` must fire once.
    const onCloseFlyout = () => {
      if (flyoutRef.isClosed) {
        return;
      }
      try {
        onClose?.();
      } finally {
        flyoutRef.close();
      }
    };

    // A child flyout has to be rendered with the id the subscription below matches on. Left
    // without an `id` prop, EUI's `useFlyoutId` generates one that nothing here can observe,
    // so no CLOSE_SESSION event would ever match.
    const flyoutElementId = session === 'inherit' ? id || flyoutId : id;

    // Subscribe to CLOSE_SESSION events for cascade closes of child flyouts.
    // When a parent session closes, child flyouts in separate React roots must
    // be explicitly closed since their deferred useEffect detection may not fire
    // reliably across roots.
    //
    // IMPORTANT: We only handle child flyouts here (session === 'inherit').
    // Main flyouts (session === 'start') must NOT be closed synchronously via
    // this handler because unmountComponentAtNode triggers a useLayoutEffect
    // cleanup that reads a stale ref (flyoutExistsInManagerRef) and calls
    // closeAllFlyouts(), which would inadvertently close unrelated sessions
    // (e.g., during goBack navigation).
    if (session === 'inherit') {
      const euiFlyoutId = flyoutElementId;
      const { subscribeToEvents } = getFlyoutManagerStore();

      const unsubscribe = subscribeToEvents((event) => {
        if (event.type !== 'CLOSE_SESSION') {
          return;
        }

        const { childFlyoutId, childHistory } = event.session;
        const shouldClose =
          euiFlyoutId === childFlyoutId ||
          childHistory?.some((entry) => entry.flyoutId === euiFlyoutId);

        if (shouldClose && !flyoutRef.isClosed) {
          flyoutRef.close();
          unsubscribe();
          this.activeFlyouts.delete(flyoutId);
        }
      });

      // Clean up subscription when flyout closes normally
      flyoutRef.onClose.then(() => {
        unsubscribe();
      });
    }

    return { flyoutRef, flyoutElementId, onCloseFlyout, renderFlyout };
  }

  public start({
    analytics,
    i18n,
    theme,
    userProfile,
    targetDomElement,
  }: SystemFlyoutStartDeps): SystemFlyoutServiceStart {
    this.targetDomElement = targetDomElement;

    return {
      open: (
        content: React.ReactElement,
        {
          session = 'start',
          title,
          defaultSize,
          onResize,
          concurrentRoot = false,
          ...options
        }: OverlaySystemFlyoutOpenOptions = {}
      ): SystemFlyoutRef => {
        const { flyoutMenuProps } = options;
        const { flyoutRef, flyoutElementId, onCloseFlyout, renderFlyout } =
          this.createManagedFlyout({
            session,
            id: options.id,
            onClose: options.onClose,
            concurrentRoot,
          });

        // Mutable title so `flyoutRef.setTitle` can retitle the open flyout.
        let currentTitle = title;
        const titleListeners = new Set<() => void>();
        const subscribeTitle = (listener: () => void) => {
          titleListeners.add(listener);
          return () => {
            titleListeners.delete(listener);
          };
        };
        const getTitle = () => currentTitle;
        flyoutRef.titleSetter = (next) => {
          if (next === currentTitle) return;
          currentTitle = next;
          titleListeners.forEach((listener) => listener());
        };
        const TitleBound = ({
          children,
        }: {
          children: (menuProps: EuiFlyoutMenuProps | undefined) => React.ReactElement;
        }) => {
          const liveTitle = React.useSyncExternalStore(subscribeTitle, getTitle);
          // flyoutMenuProps.title takes precedence over top-level title
          return children(
            liveTitle || flyoutMenuProps ? { title: liveTitle, ...flyoutMenuProps } : undefined
          );
        };

        // Render the flyout content using EuiFlyout with session management
        // This ensures full EUI Flyout System integration
        renderFlyout(
          <KibanaRenderContextProvider
            analytics={analytics}
            i18n={i18n}
            theme={theme}
            userProfile={userProfile}
          >
            {/* `OverlaySystemFlyoutOpenOptions` is built from `Omit<EuiFlyoutProps |
                EuiFlyoutResizableProps, …>`; omitting over that union widens `type`, so narrow it
                back to `SystemFlyoutType` to seed the controller. */}
            <SystemFlyoutController
              initialType={options.type as SystemFlyoutType | undefined}
              initialSize={options.size}
              resetSizeTarget={defaultSize ?? options.size}
              onResize={onResize}
            >
              {({ type, size, onResize: handleResize }) => (
                <TitleBound>
                  {(mergedFlyoutMenuProps) => (
                    <EuiFlyout
                      {...options}
                      id={flyoutElementId}
                      type={type}
                      size={size}
                      onResize={handleResize}
                      flyoutMenuProps={mergedFlyoutMenuProps}
                      session={session}
                      onClose={onCloseFlyout}
                      aria-label={options['aria-label']}
                      aria-labelledby={options['aria-labelledby']}
                    >
                      {content}
                    </EuiFlyout>
                  )}
                </TitleBound>
              )}
            </SystemFlyoutController>
          </KibanaRenderContextProvider>
        );

        return flyoutRef;
      },

      openTemplate: (
        options: OverlayFlyoutTemplateOpenOptions,
        Content: OverlayFlyoutTemplateContent
      ): OverlayRef => {
        // `session` is read but not consumed: `FlyoutTemplate` applies its own default and
        // forwards it down, so it stays on the spread.
        const { onClose, concurrentRoot = false, ...templateProps } = options;
        const { flyoutRef, flyoutElementId, onCloseFlyout, renderFlyout } =
          this.createManagedFlyout({
            session: templateProps.session,
            id: templateProps.id,
            onClose,
            concurrentRoot,
          });

        // `onClose` is deliberately absent: the template keeps it a required element prop, fed
        // by the `onClose` handed to `Content`, and composes `close` in behind it.
        const managed: FlyoutTemplateManaged = {
          props: { ...templateProps, id: flyoutElementId },
          close: onCloseFlyout,
        };

        renderFlyout(
          <KibanaRenderContextProvider
            analytics={analytics}
            i18n={i18n}
            theme={theme}
            userProfile={userProfile}
          >
            <FlyoutTemplateManagedProvider value={managed}>
              <FlyoutMountGuard onError={onCloseFlyout}>
                <Content onClose={onCloseFlyout} />
              </FlyoutMountGuard>
            </FlyoutTemplateManagedProvider>
          </KibanaRenderContextProvider>
        );

        return flyoutRef;
      },
    };
  }

  /**
   * Cleanup method for when the service is stopped
   */
  public closeAllFlyouts(): void {
    this.activeFlyouts.forEach((flyout) => flyout.close());
    this.activeFlyouts.clear();
  }

  public stop(): void {
    this.closeAllFlyouts();
    this.targetDomElement = null;
  }
}
