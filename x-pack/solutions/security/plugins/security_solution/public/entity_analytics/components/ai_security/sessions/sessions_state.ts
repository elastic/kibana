/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * What the page knows about the space's sessions. With the stored mode on, an index that isn't there
 * yet is `missing`. A read that failed is `error`, and a read that hasn't finished is `loading`. A
 * direct read is never missing.
 */
export type SessionsState = 'loading' | 'missing' | 'error' | 'ready';

export const getSessionsState = ({
  isLoading,
  isError,
  missing,
}: {
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly missing?: boolean;
}): SessionsState => {
  if (isError) return 'error';
  if (isLoading) return 'loading';
  return missing ? 'missing' : 'ready';
};
