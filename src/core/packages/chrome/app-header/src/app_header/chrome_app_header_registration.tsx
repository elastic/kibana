/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { useChromeService } from '@kbn/core-chrome-browser-context';
import type { ChromeAppHeaderConfig } from '@kbn/core-chrome-browser';

/**
 * Low-level registration hook for wrappers that need Chrome-owned header placement.
 * Prefer rendering `AppHeader` directly. New uses should be reviewed by `@elastic/appex-sharedux`.
 */
export const useChromeAppHeaderRegistration = (config: ChromeAppHeaderConfig) => {
  const chrome = useChromeService();
  const unregisterRef = useRef<(() => void) | undefined>(undefined);
  const isActive = chrome.getChromeStyle() === 'project';

  useLayoutEffect(() => {
    unregisterRef.current?.();
    unregisterRef.current = undefined;

    if (!isActive) {
      return;
    }

    const unregister = chrome.appHeader.set(config);
    unregisterRef.current = unregister;

    return () => {
      if (unregisterRef.current === unregister) {
        unregisterRef.current = undefined;
      }
      unregister();
    };
  }, [chrome, config, isActive]);
};

/**
 * Registers header configuration for Chrome-owned top-bar placement.
 * Prefer rendering `AppHeader` directly. Use this only when sticky or shared top navigation, or
 * other layout constraints, require Chrome to own the header slot. New uses should be reviewed by
 * `@elastic/appex-sharedux`.
 */
export const ChromeAppHeaderRegistration = React.memo<ChromeAppHeaderConfig>((props) => {
  const {
    title,
    back,
    tabs,
    badges,
    menu,
    favorite,
    share,
    experimentalDashboardAiAction,
    description,
    metadata,
    statusSummary,
    spacing,
  } = props;

  const config = useMemo<ChromeAppHeaderConfig>(
    () => ({
      title,
      back,
      tabs,
      badges,
      menu,
      favorite,
      share,
      experimentalDashboardAiAction,
      ...(description
        ? { description }
        : metadata?.length
          ? { metadata }
          : statusSummary
            ? { statusSummary }
            : {}),
      spacing,
    }),
    [
      title,
      back,
      tabs,
      badges,
      menu,
      favorite,
      share,
      experimentalDashboardAiAction,
      description,
      metadata,
      statusSummary,
      spacing,
    ]
  );

  useChromeAppHeaderRegistration(config);

  return null;
});

ChromeAppHeaderRegistration.displayName = 'ChromeAppHeaderRegistration';
