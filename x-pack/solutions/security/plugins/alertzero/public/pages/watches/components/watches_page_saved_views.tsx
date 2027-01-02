/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import { useHistory } from 'react-router-dom';
import { useCurrentUserProfile } from '@kbn/agentic-investigations-plugin/public';
import { serializeQueueState, type QueueState } from '../../investigations/queue_state';
import { ViewsPanel } from '../../investigations/views_panel';

/**
 * The saved views section on pages outside the Investigations queue. Opening a view goes to the
 * queue with that view applied; saving one is left to the queue, where the filters are.
 */
export const WatchesPageSavedViews: React.FC = () => {
  const history = useHistory();
  const currentUser = useCurrentUserProfile();

  const toLocation = useCallback(
    (next: QueueState) => ({ pathname: '/', search: serializeQueueState(next) }),
    []
  );
  const openState = useCallback(
    (next: QueueState) => history.push(toLocation(next)),
    [history, toLocation]
  );
  const getStateHref = useCallback(
    (next: QueueState) => history.createHref(toLocation(next)),
    [history, toLocation]
  );

  return (
    <ViewsPanel
      onOpenState={openState}
      getStateHref={getStateHref}
      hasCurrentUserProfile={currentUser.data !== undefined}
    />
  );
};
