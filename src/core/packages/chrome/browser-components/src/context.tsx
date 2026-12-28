/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FC, PropsWithChildren } from 'react';
import React, { createContext, useContext, useEffect, useMemo, useRef } from 'react';
import { skip } from 'rxjs';
import type { InternalApplicationStart } from '@kbn/core-application-browser-internal';
import type { DocLinksStart } from '@kbn/core-doc-links-browser';
import type { HttpStart } from '@kbn/core-http-browser';
import type { CustomBrandingStart } from '@kbn/core-custom-branding-browser';
import type { NotificationsStart } from '@kbn/core-notifications-browser';

export interface ChromeComponentsDeps {
  application: Pick<
    InternalApplicationStart,
    'navigateToUrl' | 'currentAppId$' | 'currentLocation$' | 'currentActionMenu$'
  >;
  http: Pick<HttpStart, 'basePath' | 'getLoadingCount$'>;
  docLinks: DocLinksStart;
  customBranding: Pick<CustomBrandingStart, 'customBranding$'>;
  notifications: Pick<NotificationsStart, 'screenReader'>;
}

interface AnnouncedPage {
  title?: string;
  location?: string;
}

interface ChromeComponentsContextValue extends ChromeComponentsDeps {
  announcedPage: React.MutableRefObject<AnnouncedPage>;
}

const ChromeComponentsContext = createContext<ChromeComponentsContextValue | null>(null);

/**
 * Provides `ChromeComponentsDeps` to all context-aware Chrome components
 * (`ClassicHeader`, `ChromeHeader`, `GridLayoutProjectSideNav`,
 * `HeaderTopBanner`, `ChromelessHeader`, `Sidebar`).
 *
 * The layout layer passes whole service contracts (narrowed via `Pick`) and wraps the
 * layout tree once. Chrome-owned state is accessed separately via `useChromeService()` hooks.
 */
export const ChromeComponentsProvider: FC<PropsWithChildren<{ value: ChromeComponentsDeps }>> = ({
  value,
  children,
}) => {
  // The provider stays mounted when full screen hides the header and its skip link.
  const announcedPage = useRef<AnnouncedPage>({});
  const { currentAppId$ } = value.application;
  useEffect(() => {
    const subscription = currentAppId$.pipe(skip(1)).subscribe(() => {
      announcedPage.current = {};
    });
    return () => subscription.unsubscribe();
  }, [currentAppId$]);

  const context = useMemo(() => ({ ...value, announcedPage }), [value]);
  return (
    <ChromeComponentsContext.Provider value={context}>{children}</ChromeComponentsContext.Provider>
  );
};

/**
 * Reads `ChromeComponentsDeps` from the nearest `ChromeComponentsProvider`.
 * Throws if called outside the provider.
 */
export const useChromeComponentsDeps = (): ChromeComponentsContextValue => {
  const ctx = useContext(ChromeComponentsContext);
  if (!ctx) throw new Error('useChromeComponentsDeps must be used within ChromeComponentsProvider');
  return ctx;
};
