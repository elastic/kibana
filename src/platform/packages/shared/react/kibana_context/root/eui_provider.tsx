/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import * as Rx from 'rxjs';
import type { FC, PropsWithChildren } from 'react';
import React, { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import useObservable from 'react-use/lib/useObservable';
import createCache from '@emotion/cache';

// We can't use the import directly because the package isn't included in the shared bundle, so below the value is hardcoded.
// However, we import this directly in the test to ensure our hardcoded selector is correct.
// import { euiIncludeSelectorInFocusTrap } from '@kbn/core-chrome-layout-constants';

import type { EuiProviderProps } from '@elastic/eui';
import { EuiBreakpointScope, EuiProvider, euiStylisPrefixer } from '@elastic/eui';
import { EUI_STYLES_GLOBAL, EUI_STYLES_UTILS } from '@kbn/core-base-common';
import {
  getColorMode,
  defaultTheme,
  getThemeConfigByName,
  DEFAULT_THEME_CONFIG,
} from '@kbn/react-kibana-context-common';
import type { UserProfileService } from '@kbn/core-user-profile-browser';
import type { ThemeServiceStart } from '@kbn/react-kibana-context-common';

export const RESPONSIVE_APP_AREA_FEATURE_FLAG = 'navigation.responsiveAppArea';

/**
 * Props for the KibanaEuiProvider.
 */
export interface KibanaEuiProviderProps extends Pick<EuiProviderProps<{}>, 'modify' | 'colorMode'> {
  theme: ThemeServiceStart;
  userProfile?: Pick<UserProfileService, 'getUserProfile$'>;
  globalStyles?: boolean;
  /**
   * Host DOM element this React root is mounted into. When provided alongside
   * `responsiveAppArea`, `EuiBreakpointScope` resolves its nearest ancestor
   * `EuiBreakpointContainer` synchronously on the first render without a marker commit.
   */
  mountElement?: HTMLElement | null;
  /**
   * Overrides the package-level `navigation.responsiveAppArea` flag binding for this root.
   */
  responsiveAppArea?: boolean;
}

const sharedCacheOptions = {
  // Set up the caches.
  // https://eui.elastic.co/docs/utilities/provider/#emotioncache-customization
  stylisPlugins: [euiStylisPrefixer], // https://emotion.sh/docs/@emotion/cache#stylisplugins

  // Enables Emotion's speedy mode in dev (same as prod).
  // This uses `insertRule` instead of default injecting <style> tags for better performance (~10x faster).
  // Historically disabled in dev for easier inspection, but it's no longer the issue: modern dev tools support editing styles.
  // docs: https://github.com/emotion-js/emotion/blob/main/packages/sheet/README.md#speedy
  speedy: true, // Enable speedy mode for better performance
};

const emotionCache = createCache({
  ...sharedCacheOptions,
  key: 'css',
  container: document.querySelector('meta[name="emotion"]') as HTMLElement,
});

const globalCache = createCache({
  ...sharedCacheOptions,
  key: EUI_STYLES_GLOBAL,
  container: document.querySelector(`meta[name="${EUI_STYLES_GLOBAL}"]`) as HTMLElement,
});

const utilitiesCache = createCache({
  ...sharedCacheOptions,
  key: EUI_STYLES_UTILS,
  container: document.querySelector(`meta[name="${EUI_STYLES_UTILS}"]`) as HTMLElement,
});

// Enable "compat mode" in Emotion caches.
emotionCache.compat = true;
globalCache.compat = true;
utilitiesCache.compat = true;

const cache = { default: emotionCache, global: globalCache, utility: utilitiesCache };

const APP_MAIN_CONTAINER_ID = 'app-main-container'; // hardcoding from @kbn/core-chrome-layout-constants to avoid package dependency
const APP_MAIN_SCROLL_CONTAINER_ID = 'app-main-scroll'; // hardcoding from @kbn/core-chrome-layout-constants to avoid package dependency

const getComponentDefaults = (
  responsiveAppArea: boolean
): EuiProviderProps<unknown>['componentDefaults'] => ({
  EuiFlyout: {
    includeSelectorInFocusTrap: `[data-eui-includes-in-flyout-focus-trap="true"]`,
    container: `#${responsiveAppArea ? APP_MAIN_CONTAINER_ID : APP_MAIN_SCROLL_CONTAINER_ID}`,
  },
  EuiPopover: {
    repositionOnScroll: true,
  },
  EuiToolTip: {
    repositionOnScroll: true,
  },
  EuiTable: {
    scrollableInline: true,
    tableLayout: 'auto',
    responsiveBreakpoint: false,
  },
});

const defaultComponentDefaults = getComponentDefaults(false);
const responsiveComponentDefaults = getComponentDefaults(true);

const responsiveAppAreaSubject = new Rx.BehaviorSubject<boolean>(false);
let responsiveAppAreaSubscription: Rx.Subscription | undefined;

/**
 * Binds the package-level `responsiveAppArea` flag stream for roots that do not receive
 * `CoreStart` directly (such as overlays and 4-arg `toMountPoint` callers).
 */
export const bindResponsiveAppArea$ = (source$: Rx.Observable<boolean>): Rx.Subscription => {
  responsiveAppAreaSubscription?.unsubscribe();
  const sub = source$.subscribe((enabled) => {
    if (responsiveAppAreaSubject.getValue() !== enabled) {
      responsiveAppAreaSubject.next(enabled);
    }
  });
  responsiveAppAreaSubscription = sub;
  return new Rx.Subscription(() => {
    sub.unsubscribe();
    if (responsiveAppAreaSubscription === sub) {
      responsiveAppAreaSubscription = undefined;
      responsiveAppAreaSubject.next(false);
    }
  });
};

const noopSubscribe = () => () => {};
const useIsStaticRender = () =>
  useSyncExternalStore(
    noopSubscribe,
    () => false,
    () => true
  );

/**
 * Resolves the host DOM element when a caller did not pass `mountElement` (e.g. `rendering.addContext`).
 * Renders a hidden `<span>` next to `{children}` until `useLayoutEffect` reads `parentElement` before paint.
 */
const useResolvedMountElement = (
  enabled: boolean,
  explicitMountElement: HTMLElement | null | undefined,
  isStaticRender: boolean
) => {
  const markerRef = useRef<HTMLSpanElement>(null);
  const [detectedElement, setDetectedElement] = useState<HTMLElement | null>(null);
  const needsMarker = enabled && explicitMountElement === undefined && !isStaticRender;

  useLayoutEffect(() => {
    if (!needsMarker) {
      setDetectedElement(null);
      return;
    }
    const parent = markerRef.current?.parentElement;
    setDetectedElement(parent?.isConnected ? parent : document.body);
  }, [needsMarker]);

  return {
    markerRef,
    showMarker: needsMarker && detectedElement === null,
    resolvedElement: explicitMountElement !== undefined ? explicitMountElement : detectedElement,
  };
};

/**
 * Prepares and returns a configured `EuiProvider` for use in Kibana roots.  In most cases, this utility context
 * should not be used.  Instead, refer to `KibanaRootContextProvider` to set up the root of Kibana.
 */
export const KibanaEuiProvider: FC<PropsWithChildren<KibanaEuiProviderProps>> = ({
  theme,
  userProfile,
  globalStyles: globalStylesProp,
  colorMode: colorModeProp,
  modify,
  mountElement,
  responsiveAppArea: responsiveAppAreaProp,
  children,
}) => {
  const { theme$ } = theme;
  const sharedResponsiveAppArea = useObservable(
    responsiveAppAreaSubject,
    responsiveAppAreaSubject.getValue()
  );
  const responsiveAppArea = responsiveAppAreaProp ?? sharedResponsiveAppArea;
  const isStaticRender = useIsStaticRender();
  const { markerRef, showMarker, resolvedElement } = useResolvedMountElement(
    responsiveAppArea,
    mountElement,
    isStaticRender
  );

  // use the selected theme if available before using the defaultTheme; this ensures that
  // Kibana loads with the currently selected theme without additional updates from default to selected
  const initialTheme = theme.getTheme?.() ?? defaultTheme;

  const kibanaTheme = useObservable(theme$, initialTheme);
  const themeColorMode = useMemo(() => getColorMode(kibanaTheme), [kibanaTheme]);

  const _theme = useMemo(() => {
    const config = getThemeConfigByName(kibanaTheme.name) || DEFAULT_THEME_CONFIG;
    return config.euiTheme;
  }, [kibanaTheme.name]);

  // In some cases-- like in Storybook or testing-- we want to explicitly override the
  // colorMode provided by the `theme`.
  const colorMode = colorModeProp || themeColorMode;

  const getUserProfile$ = useMemo(
    () => userProfile?.getUserProfile$ ?? Rx.of,
    [userProfile?.getUserProfile$]
  );
  const userProfileData = useObservable(getUserProfile$(), null);

  // If the high contrast mode value is undefined, EUI will use the OS level setting.
  const userSettings = userProfileData?.userSettings;
  let highContrastMode: boolean | undefined;
  if (userSettings?.contrastMode && userSettings?.contrastMode !== 'system') {
    highContrastMode = userSettings.contrastMode === 'high';
  }

  // This logic was drawn from the Core theme provider, and wasn't present (or even used)
  // elsewhere.  Should be a passive addition to anyone using the older theme provider(s).
  const globalStyles = globalStylesProp === false ? false : undefined;

  const componentDefaults = responsiveAppArea
    ? responsiveComponentDefaults
    : defaultComponentDefaults;

  return (
    <EuiProvider
      {...{
        cache,
        modify,
        colorMode,
        globalStyles,
        utilityClasses: globalStyles,
        highContrastMode,
        theme: _theme,
        componentDefaults,
      }}
    >
      {responsiveAppArea ? (
        <EuiBreakpointScope element={resolvedElement}>
          {showMarker && <span hidden ref={markerRef} />}
          {children}
        </EuiBreakpointScope>
      ) : (
        children
      )}
    </EuiProvider>
  );
};
