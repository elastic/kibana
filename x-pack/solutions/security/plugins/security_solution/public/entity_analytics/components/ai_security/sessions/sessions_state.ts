/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * What the page knows about the space's sessions. `off` is only the advanced setting being off. An
 * index that isn't there yet (`missing`) and a read that failed (`error`, such as an OS user with no
 * read on the index) are their own states, and so is a read that hasn't finished (`loading`).
 */
export type SessionsState = 'off' | 'loading' | 'missing' | 'error' | 'ready';

export const getSessionsState = ({
  enabled,
  isLoading,
  isError,
  missing,
}: {
  readonly enabled: boolean;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly missing?: boolean;
}): SessionsState => {
  if (!enabled) return 'off';
  if (isError) return 'error';
  if (isLoading) return 'loading';
  return missing ? 'missing' : 'ready';
};
