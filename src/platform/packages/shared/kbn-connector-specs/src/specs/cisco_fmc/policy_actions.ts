/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { fmcRequest, idSegment, readPage, withoutLinks } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  CreateAccessRuleInput,
  GetAccessRulesInput,
  ListAccessPoliciesInput,
  ListInput,
} from './types';
import {
  CreateAccessRuleInputSchema,
  GetAccessRulesInputSchema,
  ListAccessPoliciesInputSchema,
  ListInputSchema,
} from './types';

const rulesPath = (policyId: string) => `/policy/accesspolicies/${idSegment(policyId)}/accessrules`;

/** `{ objects: [{ id, type }] }` for a list that was given, otherwise nothing. FMC drops a reference without a type. */
const objectRefs = (refs?: Array<{ id: string; type: string }>) =>
  refs === undefined ? undefined : { objects: refs.map(({ id, type }) => ({ id, type })) };

const zoneRefs = (ids?: string[]) => objectRefs(ids?.map((id) => ({ id, type: 'SecurityZone' })));

export const policyActions: ConnectorSpec['actions'] = {
  listAccessPolicies: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listAccessPolicies,
    input: ListAccessPoliciesInputSchema,
    handler: async (ctx, input: ListAccessPoliciesInput) =>
      readPage(ctx, 'listAccessPolicies', '/policy/accesspolicies', input, { name: input.name }),
  },

  getAccessRules: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getAccessRules,
    input: GetAccessRulesInputSchema,
    handler: async (ctx, input: GetAccessRulesInput) => ({
      policyId: input.policyId,
      ...(await readPage(ctx, 'getAccessRules', rulesPath(input.policyId), input)),
    }),
  },

  listSecurityZones: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listSecurityZones,
    input: ListInputSchema,
    handler: async (ctx, input: ListInput) =>
      readPage(ctx, 'listSecurityZones', '/object/securityzones', input),
  },

  createAccessRule: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.createAccessRule,
    input: CreateAccessRuleInputSchema,
    handler: async (ctx, input: CreateAccessRuleInput) => {
      const optional = {
        enabled: input.enabled,
        sourceNetworks: objectRefs(input.sourceNetworkIds),
        destinationNetworks: objectRefs(input.destinationNetworkIds),
        sourceZones: zoneRefs(input.sourceZoneIds),
        destinationZones: zoneRefs(input.destinationZoneIds),
        logBegin: input.logBegin,
        logEnd: input.logEnd,
        sendEventsToFMC: input.sendEventsToFMC,
      };
      const body = {
        type: 'AccessRule',
        name: input.name,
        action: input.action,
        ...Object.fromEntries(Object.entries(optional).filter(([, value]) => value !== undefined)),
      };
      const data = await fmcRequest(ctx, {
        action: 'createAccessRule',
        method: 'POST',
        path: rulesPath(input.policyId),
        domainUUID: input.domainUUID,
        params: {
          section: input.section,
          insertBefore: input.insertBefore,
          insertAfter: input.insertAfter,
        },
        data: body,
      });
      return withoutLinks(data);
    },
  },
};
