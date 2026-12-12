/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useReducer } from 'react';
import { useCanvasAwaitingActivitySince, useCanvasEndAwaitingActivity } from '../state_management';
import { getAwaitingActivityRemainingMs } from './awaiting_activity';
import type { ComponentWithActivityKind } from './component_with_activity_kind';

/**
 * Whether the component is waiting for its first activity after a save. It is the single place
 * the nodes ask. `id` is the id of a source or destination, or the node id of a processing slot.
 * The wait ends when `hasActivity` turns true, or on its own when the time runs out.
 */
export const useIsAwaitingActivity = (
  kind: ComponentWithActivityKind,
  id: string,
  hasActivity: boolean
): boolean => {
  const since = useCanvasAwaitingActivitySince(kind, id);
  const endAwaitingActivity = useCanvasEndAwaitingActivity();
  const [, rerender] = useReducer((count: number) => count + 1, 0);

  useEffect(() => {
    const remainingMs = getAwaitingActivityRemainingMs(since, Date.now());
    if (remainingMs <= 0) {
      return;
    }
    const timeout = setTimeout(rerender, remainingMs);
    return () => clearTimeout(timeout);
  }, [since]);

  useEffect(() => {
    if (hasActivity && since !== undefined) {
      endAwaitingActivity(kind, id);
    }
  }, [hasActivity, since, kind, id, endAwaitingActivity]);

  return !hasActivity && getAwaitingActivityRemainingMs(since, Date.now()) > 0;
};
