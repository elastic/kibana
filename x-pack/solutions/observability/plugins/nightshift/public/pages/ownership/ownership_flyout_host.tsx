/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/public';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { Router } from '@kbn/shared-ux-router';
import { createMemoryHistory } from 'history';
import React, { useEffect, useMemo, useState } from 'react';
import ReactDOM from 'react-dom';
import type { FocusedSignificantEventService } from '../../chat/focused_significant_event_service';
import type { NightshiftStartDependencies } from '../../types';
import { ObjectFlyoutProvider } from './ownership_flyouts';
import { useOpenObject, type ObjectRef } from './object_navigation';

export interface OwnershipFlyoutHostDeps {
  coreStart: CoreStart;
  pluginsStart: NightshiftStartDependencies;
  focusedSignificantEventService: FocusedSignificantEventService;
  isServerless: boolean;
}

/** Hands the host's `open` out once it is mounted, and opens what was asked for first. */
const Opener = ({
  initial,
  onReady,
}: {
  initial: ObjectRef;
  onReady: (open: (ref: ObjectRef) => void) => void;
}) => {
  const open = useOpenObject();
  useEffect(() => {
    onReady(open);
    open(initial);
    // Once, on mount: later requests go through `onReady`'s `open`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
};

/**
 * The team and service flyouts for a host outside the Nightshift app (an investigation's header),
 * which has none of the app's providers: it brings Kibana services, React Query and a memory
 * router (the flyouts read the location for their tab, and never change the page's URL).
 */
export const OwnershipFlyoutHost = ({
  initial,
  onReady,
  onClosed,
  deps,
}: {
  initial: ObjectRef;
  onReady: (open: (ref: ObjectRef) => void) => void;
  onClosed: () => void;
  deps: OwnershipFlyoutHostDeps;
}) => {
  const { coreStart, pluginsStart, focusedSignificantEventService, isServerless } = deps;
  const history = useMemo(() => createMemoryHistory(), []);
  const services = useMemo(
    () => ({
      ...coreStart,
      ...pluginsStart,
      isServerless,
      appParams: { history },
      focusedSignificantEventService,
    }),
    [coreStart, pluginsStart, isServerless, history, focusedSignificantEventService]
  );
  // Per mount: the cache lives and dies with the flyouts.
  const [queryClient] = useState(() => new QueryClient());
  return (
    <KibanaContextProvider services={services}>
      <Router history={history}>
        <QueryClientProvider client={queryClient}>
          <ObjectFlyoutProvider onClosed={onClosed} overlay inheritSession>
            <Opener initial={initial} onReady={onReady} />
          </ObjectFlyoutProvider>
        </QueryClientProvider>
      </Router>
    </KibanaContextProvider>
  );
};

let current: { open: (ref: ObjectRef) => void; unmount: () => void } | undefined;

/**
 * Shows a team or service flyout on top of whatever page is open, in its own React root, and
 * removes the root when the flyout closes. A second call while one is open stacks as a child.
 */
export const openOwnershipObject = (ref: ObjectRef, deps: OwnershipFlyoutHostDeps): void => {
  if (current) {
    current.open(ref);
    return;
  }
  const container = document.createElement('div');
  document.body.appendChild(container);
  const unmount = () => {
    ReactDOM.unmountComponentAtNode(container);
    container.remove();
    current = undefined;
  };
  const handle = { open: (_: ObjectRef) => {}, unmount };
  current = handle;
  ReactDOM.render(
    deps.coreStart.rendering.addContext(
      <OwnershipFlyoutHost
        initial={ref}
        deps={deps}
        onReady={(open) => {
          handle.open = open;
        }}
        // After the flyout's own close has finished, not inside its render.
        onClosed={() => setTimeout(unmount, 0)}
      />
    ),
    container
  );
};
