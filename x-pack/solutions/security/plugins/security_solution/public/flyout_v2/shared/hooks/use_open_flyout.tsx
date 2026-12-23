/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import React, { Suspense, useCallback } from 'react';
import { useStore } from 'react-redux-v7';
import { useHistory } from 'react-router-dom';
import type {
  OverlaySystemFlyoutOpenOptions,
  OverlaySystemFlyoutRef,
} from '@kbn/core-overlays-browser';
import { useKibana } from '../../../common/lib/kibana';
import { flyoutProviders } from '../components/flyout_provider';
import { FlyoutLoading } from '../components/flyout_loading';
import type { FlyoutTelemetryMeta } from './use_flyout_telemetry';
import { trackFlyoutOpen } from './use_flyout_telemetry';
import { FlyoutSessionContextProvider, useFlyoutSessionContext } from '../../session_context';
import type { MainFlyoutSession } from '../../session_context';
import { FLYOUT_SURFACE } from '../../../common/lib/telemetry';
import { getStoredFlyoutType } from './use_flyout_push_vs_overlay';
import { getStoredFlyoutWidth, setStoredFlyoutWidth } from './use_flyout_width';

/**
 * Opens a system flyout, optionally reporting telemetry for it. When `meta` is provided, an
 * opened event fires immediately and a matching closed event (with the dwell time) fires once the
 * returned `OverlayRef`'s `onClose` resolves.
 */
export interface OpenFlyoutOptions {
  /**
   * When false, open at `properties.size` instead of the persisted Security flyout width.
   * Use this when the flyout must match another flyout's named size, such as the conversation
   * details flyout.
   */
  persistWidth?: boolean;
}

export type OpenFlyout = (
  children: ReactNode,
  properties: OverlaySystemFlyoutOpenOptions,
  meta?: FlyoutTelemetryMeta,
  sessionOverride?: MainFlyoutSession,
  options?: OpenFlyoutOptions
) => OverlaySystemFlyoutRef;

/**
 * Shared, instrumented replacement for the `overlays.openSystemFlyout(flyoutProviders({...}),
 * properties)` block that every v2 flyout open site repeats. Centralizing it here means every
 * caller gets open/close telemetry (including dwell time, via the `OverlayRef.onClose` promise)
 * for free, just by passing a `meta` describing what's being opened.
 *
 * Must be used within the Security Solution app shell (Redux store + router + Kibana services).
 */
export const useOpenFlyout = (): OpenFlyout => {
  const { services } = useKibana();
  const { overlays, storage } = services;
  const store = useStore();
  const history = useHistory();
  const {
    session: mainSession,
    historyKey,
    type: mainType,
    size: mainSize,
  } = useFlyoutSessionContext();

  return useCallback(
    (children, properties, meta, sessionOverride, options) => {
      const session = sessionOverride ?? mainSession;
      // Seed the flyout's push/overlay mode from the persisted preference (read
      // fresh at open time), unless the caller or the main session pinned a `type`. The
      // core system flyout keeps this reactive, so the settings menu can switch
      // it live afterwards.
      const type = properties.type ?? mainType ?? getStoredFlyoutType(storage);

      // Child flyouts are always overlays and don't own a persisted width, so the settings menu
      // (push/overlay toggle + reset size) is inert for them — the header hides the gear entirely.
      // A numeric main session size is also ignored here: EUI throws on a numeric size for
      // `session: 'inherit'`.
      const isChildFlyout = properties.session === 'inherit';
      // A size pinned on the session replaces the persisted Security width for this open.
      // `defaultSize` is that same width so Reset size can return to it. `onResize` is omitted
      // so a resize here does not overwrite the user's saved Security width. The pin is not
      // copied onto the flyout this opens, same as `type`.
      const pinnedSize = !isChildFlyout ? mainSize : undefined;

      // Persist/restore the user-resized width for main flyouts (document/entity/…) only.
      // Tool flyouts (surface === TOOL) are skipped: they can open side-by-side with a document,
      // where a saved standalone width can't be honored (EUI clamps it to the sibling's leftover
      // space). Child flyouts (session: 'inherit') are also skipped. `defaultSize` records the
      // flyout's default so the settings menu can reset back to it, and `onResize` persists the
      // width whenever the user resizes — composing with, rather than overwriting, any `onResize`
      // the caller supplied.
      const persistsWidth =
        pinnedSize === undefined &&
        options?.persistWidth !== false &&
        !isChildFlyout &&
        meta?.surface !== FLYOUT_SURFACE.TOOL;
      const storedWidth = persistsWidth ? getStoredFlyoutWidth(storage) : undefined;
      let sizeProperties: Partial<OverlaySystemFlyoutOpenOptions> = {};
      if (isChildFlyout && properties.size === 'm') {
        // EUI does not allow a parent and a child flyout that are both named size `m`, and a main
        // flyout opens at `m` by default. A child opens one size down.
        sizeProperties = { size: 's' };
      } else if (pinnedSize !== undefined) {
        sizeProperties = { size: pinnedSize, maxWidth: false, defaultSize: pinnedSize };
      } else if (persistsWidth) {
        sizeProperties = {
          size: storedWidth ?? properties.size,
          defaultSize: properties.size,
          onResize: (width: number) => {
            setStoredFlyoutWidth(storage, width);
            properties.onResize?.(width);
          },
        };
      }

      const ref = overlays.openSystemFlyout(
        flyoutProviders({
          services,
          store,
          history,
          children: (
            <FlyoutSessionContextProvider value={{ session, historyKey, isChildFlyout }}>
              <Suspense fallback={<FlyoutLoading />}>{children}</Suspense>
            </FlyoutSessionContextProvider>
          ),
        }),
        { ...properties, type, ...sizeProperties }
      );

      if (meta) {
        trackFlyoutOpen(services.telemetry, ref, meta);
      }

      return ref;
    },
    [overlays, storage, services, store, history, mainSession, historyKey, mainType, mainSize]
  );
};
