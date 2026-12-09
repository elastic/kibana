/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { flushSync } from 'react-dom';
import { useHistory } from 'react-router-dom';
import useMountedState from 'react-use/lib/useMountedState';

/** Goes to `path` once an action on the page's rule or profile is done, such as deleting it. */
export const useLeaveAfterAction = (path: string) => {
  const history = useHistory();
  const isMounted = useMountedState();
  // An action tried again from its error toast can end after the user went elsewhere. Leaving
  // renders at once: the lists already dropped the rule or profile, which would show as not found.
  return useCallback(() => {
    if (isMounted()) {
      flushSync(() => history.push(path));
    }
  }, [history, isMounted, path]);
};
