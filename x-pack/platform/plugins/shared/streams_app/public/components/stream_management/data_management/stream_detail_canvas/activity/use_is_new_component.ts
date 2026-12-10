/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useReducer } from 'react';
import { useCanvasNewComponentSavedAt } from '../state_management';
import { getNewComponentRemainingMs, type NewComponentKind } from './new_components';

export { NEW_COMPONENT_KIND, type NewComponentKind } from './new_components';

/**
 * Whether a save in this session just added the component, so that it may still be coming up. It
 * is the single place the nodes ask. `key` is the id of a source or destination, or the node id
 * of a processing slot. It turns false on its own when the period ends.
 */
export const useIsNewComponent = (kind: NewComponentKind, key: string): boolean => {
  const savedAt = useCanvasNewComponentSavedAt(kind, key);
  const [, rerender] = useReducer((count: number) => count + 1, 0);

  useEffect(() => {
    const remainingMs = getNewComponentRemainingMs(savedAt, Date.now());
    if (remainingMs <= 0) {
      return;
    }
    const timeout = setTimeout(rerender, remainingMs);
    return () => clearTimeout(timeout);
  }, [savedAt]);

  return getNewComponentRemainingMs(savedAt, Date.now()) > 0;
};
