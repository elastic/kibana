/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { hflRequest } from './client';
import { CreateIocInputSchema, ListIocSourcesInputSchema } from './types';
import type { CreateIocInput, ListIocSourcesInput } from './types';

export const iocActions: ConnectorSpec['actions'] = {
  listIocSources: {
    isTool: true,
    scope: 'read',
    description:
      'List the sources that hold indicators of compromise, with the ID of each. Returns count, next and results. For the next page, increase offset by limit, until next is null.',
    input: ListIocSourcesInputSchema,
    handler: async (ctx, input: ListIocSourcesInput) =>
      hflRequest(ctx, {
        method: 'GET',
        path: '/threat_intelligence/IOCSource/',
        params: { search: input.search, limit: input.limit, offset: input.offset },
      }),
  },

  createIoc: {
    isTool: false,
    scope: 'write',
    description:
      'Add one indicator to a source, enabled, with the detect, block and quarantine options given (default: detect only). Returns the answer of the HarfangLab manager. Which endpoints use the source, and whether they block, also depends on the HarfangLab configuration: check it there. Adding an indicator that the source already has fails. The source ID comes from listIocSources.',
    input: CreateIocInputSchema,
    handler: async (ctx, input: CreateIocInput) =>
      hflRequest(ctx, {
        method: 'POST',
        path: '/threat_intelligence/IOCRule/',
        data: {
          source_id: input.sourceId,
          type: input.type,
          value: input.value,
          enabled: true,
          endpoint_detection: input.detect,
          block_on_agent: input.block,
          quarantine_on_agent: input.quarantine,
          description: input.description,
        },
      }),
  },
};
