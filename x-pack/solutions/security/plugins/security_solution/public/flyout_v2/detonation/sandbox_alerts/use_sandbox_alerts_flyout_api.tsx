/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { lazy, useCallback, useMemo } from 'react';
import type { OverlaySystemFlyoutOpenOptions } from '@kbn/core-overlays-browser';
import { FLYOUT_SESSION_KIND } from '../../../common/lib/telemetry';
import { useDefaultDocumentFlyoutProperties } from '../../shared/hooks/use_default_flyout_properties';
import { useOpenFlyout } from '../../shared/hooks/use_open_flyout';
import { buildFlyoutNavTitle } from '../../shared/utils/build_flyout_nav_title';
import { useFlyoutSessionContext } from '../../session_context';
import type { SandboxAlert } from './data';
import { SANDBOX_ALERT, SANDBOX_ALERTS } from './translations';

// Lazy-loaded so the flyouts only load when they are opened.
const SandboxAlertsFlyout = lazy(() =>
  import('./sandbox_alerts_flyout').then((m) => ({ default: m.SandboxAlertsFlyout }))
);
const SandboxAlertFlyout = lazy(() =>
  import('./sandbox_alert_flyout').then((m) => ({ default: m.SandboxAlertFlyout }))
);

export interface SandboxAlertsFlyoutApi {
  /** Opens the list of sandbox alerts on top of the current flyout (the back button returns). */
  openSandboxAlertsFlyout: () => void;
  /** Opens one sandbox alert as a child flyout, next to the list it was opened from. */
  openSandboxAlertFlyout: (alert: SandboxAlert) => void;
}

/** Prototype API to open the Sandbox Alerts flyouts. Use from inside a flyout. */
export const useSandboxAlertsFlyoutApi = (): SandboxAlertsFlyoutApi => {
  const { historyKey } = useFlyoutSessionContext();
  const defaultFlyoutProperties = useDefaultDocumentFlyoutProperties();
  const openFlyout = useOpenFlyout();

  const openSandboxAlertsFlyout = useCallback(() => {
    const properties: OverlaySystemFlyoutOpenOptions = {
      ...defaultFlyoutProperties,
      historyKey,
      session: FLYOUT_SESSION_KIND.START,
      title: SANDBOX_ALERTS,
    };
    openFlyout(<SandboxAlertsFlyout />, properties, undefined, FLYOUT_SESSION_KIND.START);
  }, [openFlyout, defaultFlyoutProperties, historyKey]);

  const openSandboxAlertFlyout = useCallback(
    (alert: SandboxAlert) => {
      const properties: OverlaySystemFlyoutOpenOptions = {
        ...defaultFlyoutProperties,
        // A child flyout next to the list, which is size M: EUI does not allow both at M.
        size: 's',
        historyKey,
        session: FLYOUT_SESSION_KIND.INHERIT,
        title: buildFlyoutNavTitle(`${SANDBOX_ALERT}: ${alert.rule}`),
      };
      openFlyout(
        <SandboxAlertFlyout alert={alert} />,
        properties,
        undefined,
        FLYOUT_SESSION_KIND.INHERIT
      );
    },
    [openFlyout, defaultFlyoutProperties, historyKey]
  );

  return useMemo(
    () => ({ openSandboxAlertsFlyout, openSandboxAlertFlyout }),
    [openSandboxAlertsFlyout, openSandboxAlertFlyout]
  );
};
