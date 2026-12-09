/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getRequestAbortedSignal } from '../get_request_aborted_signal';
import { getIndices } from '../../lib/helpers/get_indices';
import { hasPartialReadAccess } from '../applications/get_partial_access';
import type { DigitalExperienceRouteHandlerResources } from '../create_digital_experience_server_route';

/**
 * Whether the user can't read every OTel logs and traces index, which the mobile routes read:
 * Elasticsearch skips the indices the user can't read, so the counts would look complete.
 */
export const isMobilePartialRead = async ({
  context,
  request,
  logger,
}: Pick<
  DigitalExperienceRouteHandlerResources,
  'context' | 'request' | 'logger'
>): Promise<boolean> => {
  const { elasticsearch } = await context.core;
  return hasPartialReadAccess({
    esClient: elasticsearch.client.asCurrentUser,
    internalEsClient: elasticsearch.client.asInternalUser,
    // Remote clusters' indices are dropped by the check, which can only resolve this cluster's.
    getIndices: async () => {
      const indices = await getIndices(context.core, logger);
      return [indices.logs, indices.traces];
    },
    signal: getRequestAbortedSignal(request.events.aborted$),
    logger,
  });
};
