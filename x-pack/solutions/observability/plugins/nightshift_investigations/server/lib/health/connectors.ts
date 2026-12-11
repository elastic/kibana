/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HealthCheck } from '../../../common/health';
import {
  getHealthConnectorBrokenMessage,
  getHealthUnverifiedMessage,
} from '../../routes/error_messages';
import type { HealthContext } from './types';

export const checkConnectors = async ({
  request,
  actions,
  getAutomations,
}: HealthContext): Promise<HealthCheck[]> => {
  if (!actions) {
    return [
      {
        area: 'connectors',
        status: 'unverified',
        item: 'connectors',
        reason: getHealthUnverifiedMessage(),
        fix: 'none',
      },
    ];
  }
  const automations = await getAutomations();
  const referenced = automations.filter(
    ({ isEnabled, completions }) => isEnabled && completions.some(({ connectorId }) => connectorId)
  );
  if (referenced.length === 0) return [];

  const client = await actions.getActionsClientWithRequest(request);
  const connectors = new Map((await client.getAll()).map((connector) => [connector.id, connector]));
  return referenced.flatMap(({ id, name, completions }) =>
    completions.flatMap(({ connectorId }): HealthCheck[] => {
      if (!connectorId) return [];
      const connector = connectors.get(connectorId);
      if (connector && !connector.isMissingSecrets) return [];
      return [
        {
          area: 'connectors',
          status: 'error',
          item: name,
          reason: getHealthConnectorBrokenMessage(connectorId),
          fix: 'configure',
          automationId: id,
        },
      ];
    })
  );
};
