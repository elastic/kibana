/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useSyncExternalStore } from 'react';
import type { QueryProfileHeat } from './query_profile_heat';

/**
 * The heat of the query most recently shown on the editor, kept for the page session so the
 * profile view and the query editor, which are in different parts of the page, can share it.
 */
let current: QueryProfileHeat | undefined;
const listeners = new Set<() => void>();

export const setQueryProfileHeat = (next: QueryProfileHeat | undefined): void => {
  current = next;
  listeners.forEach((listener) => listener());
};

/** Takes the shares off the editor, such as when the query runs again and they describe an older run. */
export const clearQueryProfileHeat = (): void => setQueryProfileHeat(undefined);

const getQueryProfileHeat = (): QueryProfileHeat | undefined => current;

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Re-renders when the shared heat changes. */
export const useQueryProfileHeat = (): QueryProfileHeat | undefined =>
  useSyncExternalStore(subscribe, getQueryProfileHeat);
