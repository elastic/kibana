/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { flyoutSizeForSession } from '../main_flyout_size';
import { RequestFlyoutLevel } from '../request_flyout_level';
import { RequestFlyoutContextProvider, useRequestFlyoutContext } from '../request_flyout_context';
import type { RequestFlyoutChildSession, RequestFlyoutConnection } from '../types';

interface Props {
  resource: string;
  historyKey: symbol;
  onClose: () => void;
  /**
   * `inherit` when this flyout is the child of an edge flyout (the session still has room for it).
   * `start` when that edge flyout is already the child of a group flyout, so this one opens a new
   * session and its own children stay beside it.
   */
  session?: RequestFlyoutChildSession;
}

/** Flyout of one resource of a grouped edge: a service → dependency flyout scoped to it. */
export function RequestFlyoutResourceFlyout({
  resource,
  historyKey,
  onClose,
  session = 'inherit',
}: Props) {
  const {
    deps,
    filters,
    connection: { sourceServiceName, sourceLabel },
  } = useRequestFlyoutContext();

  // The data hooks refetch when `dependencies` changes identity.
  const value = useMemo(() => {
    const connection: RequestFlyoutConnection = {
      sourceServiceName,
      sourceLabel,
      targetLabel: resource,
      dependencies: [resource],
      dependencyName: resource,
    };
    return { deps, filters, connection };
  }, [deps, filters, sourceServiceName, sourceLabel, resource]);

  const title = `${sourceLabel} → ${resource}`;

  return (
    <RequestFlyoutContextProvider value={value}>
      <RequestFlyoutLevel
        data-test-subj="requestFlyoutResourceFlyout"
        title={title}
        onClose={onClose}
        session={session}
        // A new session is its own main: match the first flyout. `fill` there covers the viewport.
        size={flyoutSizeForSession(session)}
        // A session holds one main flyout and one child. When this flyout inherited the parent's
        // child slot, its own children start a session. When it started a session, they inherit it.
        childSession={session === 'inherit' ? 'start' : 'inherit'}
        historyKey={historyKey}
      />
    </RequestFlyoutContextProvider>
  );
}
