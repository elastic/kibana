/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isBoom } from '@hapi/boom';
import { resolveNightshiftModelForRequest } from '@kbn/nightshift-ai';
import type { HealthCheck } from '../../../common/health';
import {
  getHealthConnectorBrokenMessage,
  getHealthModelUnresolvedMessage,
  getHealthUnverifiedMessage,
} from '../../routes/error_messages';
import type { HealthContext } from './types';

export const checkModel = async ({
  request,
  inference,
  savedObjects,
  uiSettings,
  actions,
}: HealthContext): Promise<HealthCheck[]> => {
  const unverified: HealthCheck[] = [
    {
      area: 'model',
      status: 'unverified',
      item: 'model',
      reason: getHealthUnverifiedMessage(),
      fix: 'none',
    },
  ];
  if (!inference || !savedObjects || !uiSettings) return unverified;
  const problem = (reason: string): HealthCheck[] => [
    { area: 'model', status: 'error', item: 'model', reason, fix: 'configure' },
  ];

  const connectorId = await resolveNightshiftModelForRequest({
    request,
    inference,
    savedObjects,
    uiSettings,
    step: 'investigation',
  }).catch(() => undefined);
  if (!connectorId) return problem(getHealthModelUnresolvedMessage());

  if (!actions) return unverified;
  const client = await actions.getActionsClientWithRequest(request);
  const connector = await client.get({ id: connectorId }).catch((error) => {
    if (isBoom(error) && error.output.statusCode === 404) return undefined;
    throw error;
  });
  return connector?.isMissingSecrets ? problem(getHealthConnectorBrokenMessage(connectorId)) : [];
};
