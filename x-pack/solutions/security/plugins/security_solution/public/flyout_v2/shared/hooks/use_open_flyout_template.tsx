/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import { useStore } from 'react-redux-v7';
import { useHistory } from 'react-router-dom';
import type {
  OverlayFlyoutTemplateContent,
  OverlayFlyoutTemplateOpenOptions,
  OverlayFlyoutTemplateStart,
} from '@kbn/core-overlays-browser';
import { useKibana } from '../../../common/lib/kibana';
import { flyoutProviders } from '../components/flyout_provider';
import { FlyoutSessionContextProvider, useFlyoutSessionContext } from '../../session_context';
import type { MainFlyoutSession } from '../../session_context';
import { getStoredFlyoutType } from './use_flyout_push_vs_overlay';
import { getStoredFlyoutWidth, setStoredFlyoutWidth } from './use_flyout_width';

export type OpenFlyoutTemplate = (
  /**
   * Renders a `FlyoutTemplate` and its zones. It gets `onClose` to pass to the template, and the
   * Security Solution providers (Redux store, router, Kibana services).
   */
  Content: OverlayFlyoutTemplateContent,
  /**
   * The template's root props. `flyoutMenuProps.title` is required: it names the flyout in EUI's
   * flyout menu and history.
   */
  options: OverlayFlyoutTemplateOpenOptions,
  sessionOverride?: MainFlyoutSession
) => ReturnType<OverlayFlyoutTemplateStart['open']>;

/**
 * Opens a flyout built with the flyout content framework (`@kbn/flyout-template`) through
 * `overlays.openFlyoutTemplate`. It is the template counterpart of `useOpenFlyout`: the flyout gets
 * the same providers, session handling, push/overlay mode and persisted width.
 *
 * Must be used within the Security Solution app shell (Redux store + router + Kibana services).
 */
export const useOpenFlyoutTemplate = (): OpenFlyoutTemplate => {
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
    (Content, options, sessionOverride) => {
      // EUI also has a `never` session (no flyout management), which Security flyouts do not use.
      const optionsSession: MainFlyoutSession | undefined =
        options.session === 'start' || options.session === 'inherit' ? options.session : undefined;
      const session: MainFlyoutSession = sessionOverride ?? optionsSession ?? mainSession;
      const type = options.type ?? mainType ?? getStoredFlyoutType(storage);

      // Child flyouts are always overlays and don't own a persisted width. EUI throws on a numeric
      // size for `session: 'inherit'`.
      const isChildFlyout = session === 'inherit';
      // A size pinned on the session replaces the persisted Security width for this open.
      const pinnedSize = !isChildFlyout ? mainSize : undefined;

      let sizeProperties: Partial<OverlayFlyoutTemplateOpenOptions> = {};
      if (isChildFlyout && options.size === 'm') {
        // EUI does not allow a parent and a child flyout that are both named size `m`, and a main
        // flyout opens at `m` by default. A child opens one size down.
        sizeProperties = { size: 's' };
      } else if (pinnedSize !== undefined) {
        sizeProperties = { size: pinnedSize, maxWidth: false };
      } else if (!isChildFlyout) {
        sizeProperties = {
          size: getStoredFlyoutWidth(storage) ?? options.size,
          onResize: (width: number) => {
            setStoredFlyoutWidth(storage, width);
            options.onResize?.(width);
          },
        };
      }

      return overlays.openFlyoutTemplate(
        { historyKey, ...options, session, type, ...sizeProperties },
        ({ onClose }) =>
          flyoutProviders({
            services,
            store,
            history,
            children: (
              <FlyoutSessionContextProvider value={{ session, historyKey, isChildFlyout }}>
                <Content onClose={onClose} />
              </FlyoutSessionContextProvider>
            ),
          })
      );
    },
    [overlays, storage, services, store, history, mainSession, historyKey, mainType, mainSize]
  );
};
