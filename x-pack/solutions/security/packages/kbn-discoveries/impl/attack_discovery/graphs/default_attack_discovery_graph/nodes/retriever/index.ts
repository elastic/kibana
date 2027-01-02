/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { Replacements } from '@kbn/elastic-assistant-common';
import type { AnonymizationFieldResponse } from '@kbn/elastic-assistant-common/impl/schemas';
import type { Document } from '@langchain/core/documents';

import type { AttackDiscoveryGraphState } from '../../../../../lib/types/graph_types';
import { AnonymizedAlertsRetriever } from './anonymized_alerts_retriever';

export { getAnonymizedAlerts } from './helpers/get_anonymized_alerts';

export const getRetrieveAnonymizedAlertsNode = ({
  alertsIndexPattern,
  anonymizationFields,
  esClient,
  logger,
  onNewReplacements,
  replacements,
  size,
  transformRetrievedDocuments,
}: {
  alertsIndexPattern?: string;
  anonymizationFields?: AnonymizationFieldResponse[];
  esClient: ElasticsearchClient;
  logger?: Logger;
  onNewReplacements?: (replacements: Replacements) => void;
  replacements?: Replacements;
  size?: number;
  /** Applied to the retrieved documents before they are stored in the graph state. */
  transformRetrievedDocuments?: (documents: Document[]) => Document[];
}): ((state: AttackDiscoveryGraphState) => Promise<AttackDiscoveryGraphState>) => {
  let localReplacements = { ...(replacements ?? {}) };
  const localOnNewReplacements = (newReplacements: Replacements) => {
    localReplacements = { ...localReplacements, ...newReplacements };

    onNewReplacements?.(localReplacements); // invoke the callback with the latest replacements
  };

  const retrieveAnonymizedAlerts = async (
    state: AttackDiscoveryGraphState
  ): Promise<AttackDiscoveryGraphState> => {
    logger?.debug(() => '---RETRIEVE ANONYMIZED ALERTS---');

    const { end, filter, start } = state;

    const retriever = new AnonymizedAlertsRetriever({
      alertsIndexPattern,
      anonymizationFields,
      end,
      esClient,
      filter,
      onNewReplacements: localOnNewReplacements,
      replacements,
      size,
      start,
    });

    const documents = await retriever
      .withConfig({ runName: 'runAnonymizedAlertsRetriever' })
      .invoke('');

    return {
      ...state,
      anonymizedDocuments:
        transformRetrievedDocuments != null ? transformRetrievedDocuments(documents) : documents,
      replacements: localReplacements,
    };
  };

  return retrieveAnonymizedAlerts;
};
