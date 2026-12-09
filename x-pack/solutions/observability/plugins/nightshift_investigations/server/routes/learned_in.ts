/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import type { ListLearnedInRunsResponse } from '../../common/learned_in';
import {
  DEFAULT_LEARNED_IN_RUNS_LIMIT,
  MAX_LEARNED_IN_RUNS_LIMIT,
  collectLearnedInRuns,
} from '../lib/learned_in_runs';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';

export const listLearnedInRunsRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/nightshift/learned_in',
  options: {
    access: 'internal',
    summary: 'The work that produced knowledge',
    description:
      'Returns the distinct investigations, scans and chats that created or changed wiki entries, teams or services in this space, with how many of each, most recent first. `query` searches the labels.',
  },
  security: { authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read] } },
  params: z.object({
    query: z
      .object({
        query: z.string().max(200).optional(),
        limit: z.coerce.number().int().min(1).max(MAX_LEARNED_IN_RUNS_LIMIT).optional(),
      })
      .optional()
      .default({}),
  }),
  handler: async ({
    request,
    params,
    getWikiPageStore,
    isWikiEnabled,
    ownershipClient,
  }): Promise<ListLearnedInRunsResponse> => {
    const [wiki, teams, services] = await Promise.all([
      isWikiEnabled() ? getWikiPageStore(request).list() : Promise.resolve({ pages: [] }),
      ownershipClient.listTeams(request),
      ownershipClient.listServices(request),
    ]);
    return collectLearnedInRuns({
      pages: wiki.pages,
      teams,
      services,
      query: params.query?.query,
      limit: params.query?.limit ?? DEFAULT_LEARNED_IN_RUNS_LIMIT,
    });
  },
});
