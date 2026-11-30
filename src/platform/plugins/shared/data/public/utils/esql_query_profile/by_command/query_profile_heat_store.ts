/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject } from 'rxjs';
import useObservable from 'react-use/lib/useObservable';
import type { QueryProfileHeat } from './query_profile_heat';

/**
 * The heat of the query most recently shown on the editor, kept for the page session so the
 * profile view and the query editor, which are in different parts of the page, can share it.
 */
const heat$ = new BehaviorSubject<QueryProfileHeat | undefined>(undefined);

export const setQueryProfileHeat = (next: QueryProfileHeat | undefined): void => heat$.next(next);

/** Takes the shares off the editor, such as when the query runs again and they describe an older run. */
export const clearQueryProfileHeat = (): void => setQueryProfileHeat(undefined);

/** Re-renders when the shared heat changes. */
export const useQueryProfileHeat = (): QueryProfileHeat | undefined =>
  useObservable(heat$, heat$.getValue());
