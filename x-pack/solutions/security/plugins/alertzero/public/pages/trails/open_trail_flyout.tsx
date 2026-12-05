/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import type { CoreStart } from '@kbn/core/public';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { AlertZeroStartDependencies } from '../../types';
import { closeTrailFlyoutOnEscape } from './close_trail_flyout_on_escape';
import { TrailFlyoutHost } from './trail_flyout_host';

interface MountTrailFlyoutOptions {
  core: CoreStart;
  startDeps: AlertZeroStartDependencies;
  alertId: string;
  /** Called when the flyout asks to close (its close button); the caller decides to unmount. */
  onClose: () => void;
}

/**
 * Mounts the trail flyout of an alert on top of whatever app is open and returns how to remove it.
 *
 * The flyout renders its own `EuiFlyout`, so it cannot go inside `core.overlays` flyouts (they wrap
 * their content in one). It gets a React root of its own, with the context every app mount gets from
 * `rendering.addContext` (i18n, theme, chrome), the Kibana services its hooks read and a
 * `QueryClient` that lives only as long as the flyout. It needs no router. When mounting throws, the
 * container and the Escape listener are removed before the error is rethrown.
 */
export const mountTrailFlyout = ({
  core,
  startDeps,
  alertId,
  onClose,
}: MountTrailFlyoutOptions): { unmount: () => void } => {
  const container = document.createElement('div');
  container.setAttribute('data-test-subj', 'alertzeroTrailFlyoutRoot');
  document.body.appendChild(container);

  const queryClient = new QueryClient();
  let stopClosingOnEscape = () => {};
  let root: Root | undefined;

  const unmount = () => {
    stopClosingOnEscape();
    root?.unmount();
    queryClient.clear();
    container.remove();
  };

  try {
    stopClosingOnEscape = closeTrailFlyoutOnEscape(onClose);
    root = createRoot(container);
    root.render(
      core.rendering.addContext(
        <KibanaContextProvider services={{ ...core, ...startDeps }}>
          <QueryClientProvider client={queryClient}>
            <TrailFlyoutHost alertId={alertId} onClose={onClose} />
          </QueryClientProvider>
        </KibanaContextProvider>
      )
    );
  } catch (error) {
    // The caller never gets `unmount`, so nothing else would remove the container or the listener.
    stopClosingOnEscape();
    queryClient.clear();
    container.remove();
    throw error;
  }

  return { unmount };
};
