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
  AddAccessRuleInput,
  DeleteAccessRuleInput,
  SetAccessRuleInput,
  ShowAccessRulebaseInput,
} from './types';
import {
  AddAccessRuleInputSchema,
  DeleteAccessRuleInputSchema,
  SetAccessRuleInputSchema,
  ShowAccessRulebaseInputSchema,
} from './types';

/** A rule number is sent as a JSON number, top and bottom as strings. */
const toPosition = (position: string): string | number =>
  /^[0-9]+$/.test(position) ? Number(position) : position;

export const ruleActions: ConnectorSpec['actions'] = {
  addAccessRule: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.addAccessRule,
    input: AddAccessRuleInputSchema,
    handler: async (ctx, input: AddAccessRuleInput) =>
      runCommand(
        ctx,
        'addAccessRule',
        'add-access-rule',
        compact({
          layer: input.layer,
          name: input.name,
          position: toPosition(input.position),
          source: input.source,
          destination: input.destination,
          service: input.service,
          action: input.action,
          enabled: input.enabled,
          track: input.trackType ? { type: input.trackType } : undefined,
          comments: input.comments,
        })
      ),
  },

  setAccessRule: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.setAccessRule,
    input: SetAccessRuleInputSchema,
    handler: async (ctx, input: SetAccessRuleInput) =>
      runCommand(
        ctx,
        'setAccessRule',
        'set-access-rule',
        compact({
          layer: input.layer,
          name: input.name,
          enabled: input.enabled,
          action: input.action,
          'new-name': input.newName,
          comments: input.comments,
        })
      ),
  },

  deleteAccessRule: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteAccessRule,
    input: DeleteAccessRuleInputSchema,
    handler: async (ctx, input: DeleteAccessRuleInput) =>
      runCommand(ctx, 'deleteAccessRule', 'delete-access-rule', {
        layer: input.layer,
        name: input.name,
      }),
  },

  showAccessRulebase: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.showAccessRulebase,
    input: ShowAccessRulebaseInputSchema,
    handler: async (ctx, input: ShowAccessRulebaseInput) =>
      runCommand(
        ctx,
        'showAccessRulebase',
        'show-access-rulebase',
        compact({
          name: input.name,
          package: input.package,
          filter: input.filter,
          limit: input.limit,
          offset: input.offset,
          'details-level': input.detailsLevel,
        })
      ),
  },
};
