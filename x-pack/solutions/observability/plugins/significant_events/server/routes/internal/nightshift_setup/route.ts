/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import { lazySchema, z } from '@kbn/zod/v4';
import type { SavedObjectsClientContract } from '@kbn/core/server';
import { resolveNightshiftModelForRequest } from '@kbn/nightshift-ai';
import {
  NIGHTSHIFT_API_PRIVILEGES,
  NIGHTSHIFT_MANAGE_AND_CONFIGURE_API_PRIVILEGES,
} from '@kbn/nightshift-shared';
import type { NightshiftSetupState } from '../../../../common/nightshift_setup';
import { createServerRoute } from '../../create_server_route';
import { assertSignificantEventsAccess } from '../../utils/assert_significant_events_access';
import { listAllSources } from '../../utils/list_all_sources';
import { runSourceDiscoveryAgent } from '../../../lib/nightshift_setup/discover_sources';
import { startNightshiftSetup } from '../../../lib/nightshift_setup/run_setup';
import { NIGHTSHIFT_SETUP_STATE_SO_TYPE } from '../../../lib/nightshift_setup/saved_object';
import { createNightshiftSetupStateStore } from '../../../lib/nightshift_setup/state_store';
import type { SignificantEventsServer } from '../../../types';

/** Spaces whose setup is being claimed on this node, so two clicks cannot both start a run. */
const claiming = new Set<string>();

// The SO is hidden and on no Nightshift privilege, so it is read with the internal client, which
// keeps the spaces extension. The routes' own privileges are the user gate.
const createStore = (server: SignificantEventsServer, spaceId: string) =>
  createNightshiftSetupStateStore({
    getSoClient: (): SavedObjectsClientContract =>
      server.core.savedObjects
        .getUnsafeInternalClient({ includedHiddenTypes: [NIGHTSHIFT_SETUP_STATE_SO_TYPE] })
        .asScopedToNamespace(spaceId),
  });

const getNightshiftSetupRoute = createServerRoute({
  endpoint: 'GET /internal/significant_events/nightshift_setup',
  options: {
    access: 'internal',
    summary: 'Get the progress of the automatic Nightshift setup',
    description:
      'Returns what the automatic setup of the current space did so far: the sources it added and the knowledge indicator generation it started.',
  },
  security: { authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read] } },
  params: lazySchema(() => z.object({})),
  handler: async ({ request, server }): Promise<NightshiftSetupState> =>
    createStore(server, request.spaceId).get(),
});

const startNightshiftSetupRoute = createServerRoute({
  endpoint: 'POST /internal/significant_events/nightshift_setup/_start',
  options: {
    access: 'internal',
    summary: 'Start the automatic Nightshift setup',
    description:
      'Has an agent find the data sources of the current space and add them as Nightshift sources, then starts knowledge indicator generation for each new source. Returns right away; the work goes on in the background and its progress is read from the GET route. Skips sources the space already has, and follows a run that is already going instead of starting another.',
  },
  security: { authz: { requiredPrivileges: NIGHTSHIFT_MANAGE_AND_CONFIGURE_API_PRIVILEGES } },
  params: lazySchema(() => z.object({})),
  handler: async ({ request, server, getScopedClients, logger }): Promise<NightshiftSetupState> => {
    const { sourcesClient, licensing, scheduleSourceOnboarding } = await getScopedClients({
      request,
    });
    await assertSignificantEventsAccess({ server, licensing });

    const { spaceId } = request;
    const store = createStore(server, spaceId);
    if (claiming.has(spaceId)) {
      return store.get();
    }
    claiming.add(spaceId);
    try {
      const { agentBuilder } = server;
      const { state, completion } = await startNightshiftSetup({
        store,
        isAgentBuilderAvailable: agentBuilder != null,
        logger,
        listSources: () => listAllSources(sourcesClient),
        createSource: (proposal) => sourcesClient.create({ ...proposal, enabled: true }),
        resolveConnectorId: () =>
          resolveNightshiftModelForRequest({
            request,
            inference: server.inference,
            savedObjects: server.core.savedObjects,
            uiSettings: server.core.uiSettings,
            step: 'discovery',
          }),
        discover: ({ connectorId, existingSources }) => {
          if (!agentBuilder) throw new Error('Agent Builder is not available');
          return runSourceDiscoveryAgent({
            agentBuilder,
            request,
            connectorId,
            existingSources,
            interactionId: uuidv4(),
            logger,
          });
        },
        // The source was just created, so its first onboarding runs whatever the continuous
        // onboarding toggle says.
        scheduleOnboarding: (source) =>
          scheduleSourceOnboarding(source, { ignoreContinuousSetting: true }),
      });
      // Not awaited: the setup outlives this request, and its state is read from the GET route.
      completion
        ?.catch((error: unknown) =>
          logger.error(`Nightshift setup ended with an unexpected error: ${String(error)}`)
        )
        .finally(() => claiming.delete(spaceId));
      if (!completion) claiming.delete(spaceId);
      return state;
    } catch (error) {
      claiming.delete(spaceId);
      throw error;
    }
  },
});

export const internalNightshiftSetupRoutes = {
  ...getNightshiftSetupRoute,
  ...startNightshiftSetupRoute,
};
