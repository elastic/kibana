/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  AgentBuilderConnectorFeatureId,
  WorkflowsConnectorFeatureId,
} from '@kbn/actions-plugin/common';
import type { SubActionConnectorType } from '@kbn/actions-plugin/server/sub_action_framework/types';
import {
  AUTH_TYPE,
  CONNECTOR_ID,
  CONNECTOR_NAME,
  ConfigSchema,
  SecretsSchema,
} from '@kbn/connector-schemas/ssh_host';
import type { Config, Secrets } from '@kbn/connector-schemas/ssh_host';
import { SshHostConnector } from './ssh_host_connector';

export const getSshHostConnectorType = ({
  allowLegacyAlgorithms = false,
}: {
  allowLegacyAlgorithms?: boolean;
} = {}): SubActionConnectorType<Config, Secrets> => ({
  id: CONNECTOR_ID,
  name: CONNECTOR_NAME,
  getService: (params) => new SshHostConnector(params, { allowLegacyAlgorithms }),
  schema: {
    config: ConfigSchema,
    secrets: SecretsSchema,
  },
  preSaveHook: async ({ config }) => {
    if (config.authType === AUTH_TYPE.Password && config.skipHostKeyVerification) {
      throw new Error('Password authentication requires a pinned host key');
    }
  },
  supportedFeatureIds: [WorkflowsConnectorFeatureId, AgentBuilderConnectorFeatureId],
  minimumLicenseRequired: 'basic' as const,
});
