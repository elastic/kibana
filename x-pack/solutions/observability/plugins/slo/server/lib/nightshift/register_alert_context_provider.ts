/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, Logger } from '@kbn/core/server';
import type { NightshiftInvestigationsServerSetup } from '@kbn/nightshift-investigations-plugin/server';
import { DefaultBurnRatesClient } from '../../services/burn_rates_client';
import { DefaultSLODefinitionRepository } from '../../services/slo_definition_repository';
import { DefaultSummaryClient } from '../../services/summary_client';
import { createSloAlertContextProvider } from './slo_alert_context_provider';
import { withAbortSignal } from './with_abort_signal';

interface RegisterAlertContextProviderParams {
  core: Pick<CoreSetup, 'getStartServices'>;
  nightshiftInvestigations?: Pick<
    NightshiftInvestigationsServerSetup,
    'registerAlertContextProvider'
  >;
  logger: Logger;
}

/** Registers the SLO burn rate context provider with Nightshift investigations, when enabled. */
export const registerAlertContextProvider = ({
  core,
  nightshiftInvestigations,
  logger,
}: RegisterAlertContextProviderParams): void => {
  if (!nightshiftInvestigations) return;

  nightshiftInvestigations.registerAlertContextProvider(
    createSloAlertContextProvider({
      logger,
      getClients: async ({ spaceId, signal, request }) => {
        const [coreStart] = await core.getStartServices();
        // Read with the caller's privileges, like the SLO routes: an investigation started by a
        // user or by the Nightshift service account only sees SLOs and data that identity can read.
        const esClient = withAbortSignal(
          coreStart.elasticsearch.client.asScoped(request).asCurrentUser,
          signal
        );
        const burnRatesClient = new DefaultBurnRatesClient(esClient);
        return {
          repository: new DefaultSLODefinitionRepository(
            coreStart.savedObjects.getScopedClient(request).asScopedToNamespace(spaceId),
            logger
          ),
          burnRatesClient,
          summaryClient: new DefaultSummaryClient(esClient, burnRatesClient),
        };
      },
    })
  );
};
