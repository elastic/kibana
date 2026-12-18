/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { APM_AGENT_CONFIGURATION_INDEX } from '@kbn/apm-sources-access-plugin/server';
import type {
  AgentConfiguration,
  AgentConfigurationIntake,
} from '../../../../common/agent_configuration/configuration_types';
import type {
  APMIndexDocumentParams,
  APMInternalESClient,
} from '../../../lib/helpers/create_es_client/create_internal_es_client';
import { getAgentConfigurationEtag } from './get_agent_configuration_etag';

export function createOrUpdateConfiguration({
  configurationId,
  configurationIntake,
  internalESClient,
}: {
  configurationId?: string;
  configurationIntake: AgentConfigurationIntake;
  internalESClient: APMInternalESClient;
}) {
  const params: APMIndexDocumentParams<AgentConfiguration> = {
    refresh: 'wait_for' as const,
    index: APM_AGENT_CONFIGURATION_INDEX,
    body: {
      agent_name: configurationIntake.agent_name,
      service: {
        name: configurationIntake.service.name,
        environment: configurationIntake.service.environment,
      },
      settings: configurationIntake.settings,
      '@timestamp': Date.now(),
      applied_by_agent: false,
      etag: getAgentConfigurationEtag(configurationIntake),
    },
  };

  // by specifying an id elasticsearch will delete the previous doc and insert the updated doc
  if (configurationId) {
    params.id = configurationId;
  }

  return internalESClient.index('create_or_update_agent_configuration', params);
}
