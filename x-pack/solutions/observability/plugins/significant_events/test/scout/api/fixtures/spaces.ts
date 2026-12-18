/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient } from '@kbn/scout-oblt';
import { COMMON_API_HEADERS } from './constants';

export const toSpaceIds = (value: unknown): string[] =>
  Array.isArray(value) &&
  value.every(
    (space) =>
      typeof space === 'object' && space !== null && 'id' in space && typeof space.id === 'string'
  )
    ? value.map((space) => space.id)
    : [];

/** Ids of the spaces whose Significant Events activity is paused right now. */
export const listPausedSpaceIds = async (kbnClient: KbnClient): Promise<Set<string>> => {
  const spaceIds = toSpaceIds(await kbnClient.spaces.list());
  const states = await Promise.all(
    spaceIds.map(async (id) => {
      const { data } = await kbnClient.request<unknown>({
        method: 'GET',
        path: `/s/${id}/internal/significant_events/maintenance/_status`,
        headers: COMMON_API_HEADERS,
        ignoreErrors: [403, 404],
      });
      return {
        id,
        state:
          typeof data === 'object' &&
          data !== null &&
          'state' in data &&
          typeof data.state === 'string'
            ? data.state
            : undefined,
      };
    })
  );
  return new Set(states.filter(({ state }) => state === 'paused').map(({ id }) => id));
};
