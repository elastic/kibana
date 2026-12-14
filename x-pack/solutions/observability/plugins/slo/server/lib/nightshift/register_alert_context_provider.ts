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
      getClients: async (spaceId, signal) => {
        const [coreStart] = await core.getStartServices();
        const esClient = withAbortSignal(coreStart.elasticsearch.client.asInternalUser, signal);
        const burnRatesClient = new DefaultBurnRatesClient(esClient);
        return {
          repository: new DefaultSLODefinitionRepository(
            coreStart.savedObjects.getUnsafeInternalClient().asScopedToNamespace(spaceId),
            logger
          ),
          burnRatesClient,
          summaryClient: new DefaultSummaryClient(esClient, burnRatesClient),
        };
      },
    })
  );
};
