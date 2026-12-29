/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { compact, runCommand } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  AddThreatIndicatorInput,
  DeleteThreatIndicatorInput,
  ListThreatIndicatorsInput,
} from './types';
import {
  AddThreatIndicatorInputSchema,
  DeleteThreatIndicatorInputSchema,
  ListThreatIndicatorsInputSchema,
} from './types';

export const threatActions: ConnectorSpec['actions'] = {
  addThreatIndicator: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.addThreatIndicator,
    input: AddThreatIndicatorInputSchema,
    handler: async (ctx, input: AddThreatIndicatorInput) =>
      runCommand(
        ctx,
        'addThreatIndicator',
        'add-threat-indicator',
        compact({
          name: input.name,
          action: input.action,
          comments: input.comments,
          observables: [
            compact({
              name: input.name,
              [input.observableType]: input.observableValue,
              confidence: input.confidence,
              severity: input.severity,
              product: input.product,
            }),
          ],
        })
      ),
  },

  deleteThreatIndicator: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteThreatIndicator,
    input: DeleteThreatIndicatorInputSchema,
    handler: async (ctx, input: DeleteThreatIndicatorInput) =>
      runCommand(ctx, 'deleteThreatIndicator', 'delete-threat-indicator', { name: input.name }),
  },

  listThreatIndicators: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listThreatIndicators,
    input: ListThreatIndicatorsInputSchema,
    handler: async (ctx, input: ListThreatIndicatorsInput) =>
      runCommand(
        ctx,
        'listThreatIndicators',
        'show-threat-indicators',
        compact({
          filter: input.filter,
          limit: input.limit,
          offset: input.offset,
          'details-level': input.detailsLevel,
        })
      ),
  },
};
