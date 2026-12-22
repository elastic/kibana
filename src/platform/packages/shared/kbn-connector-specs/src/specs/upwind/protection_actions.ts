/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { failOnUpstreamErrors, orgPath, vendorRequest } from './client';
import { INDICATOR_LOOKUP_LIMIT, INDICATOR_LOOKUP_MAX_PAGES, VENDOR } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import { searchPage } from './inventory_actions';
import type {
  CreateMalwareIndicatorsInput,
  ListPoliciesInput,
  SearchMalwareIndicatorsInput,
  UpdatePolicyInput,
} from './types';
import {
  CreateMalwareIndicatorsInputSchema,
  ListPoliciesInputSchema,
  SearchMalwareIndicatorsInputSchema,
  UpdatePolicyInputSchema,
} from './types';

interface Indicator {
  hash?: string;
  action?: string;
}
interface Policy {
  policy_id?: string;
  id?: string;
  is_enabled?: boolean;
}
interface Page<T> {
  items: T[];
  metadata?: { next_cursor?: string };
}

const INDICATOR_SEARCH = '/threats/management/indicators/malware/search';
const POLICY_SEARCH = '/threats/policies/search';

/**
 * Reads every existing indicator for the given hashes, following next_cursor. Stops at a repeated
 * cursor or the page cap and then fails: a create decided on a partial read could conflict.
 */
const existingIndicators = async (
  ctx: ActionContext,
  hashes: string[]
): Promise<Map<string, string | undefined>> => {
  const found = new Map<string, string | undefined>();
  let cursor: string | undefined;
  for (let page = 0; page < INDICATOR_LOOKUP_MAX_PAGES; page++) {
    const { data } = await vendorRequest<Page<Indicator>>(ctx, {
      method: 'POST',
      path: orgPath(ctx, 'v2', INDICATOR_SEARCH),
      params: { limit: INDICATOR_LOOKUP_LIMIT, cursor },
      data: { conditions: [{ field: 'hash', operator: 'in', value: hashes }] },
    });
    failOnUpstreamErrors('createMalwareIndicators', data);
    for (const { hash, action } of data.items) {
      if (hash) found.set(hash.toLowerCase(), action);
    }
    const next = data.metadata?.next_cursor;
    if (!next) return found;
    if (next === cursor) break;
    cursor = next;
  }
  throw new Error(
    `${VENDOR} createMalwareIndicators could not read every existing indicator for these hashes; nothing was created`
  );
};

/** Finds one policy by policy_id; fails with "found none of the requested policies" when there is none. */
const findPolicy = async (ctx: ActionContext, policyId: string): Promise<Policy> => {
  const { data } = await vendorRequest<Page<Policy>>(ctx, {
    method: 'POST',
    path: orgPath(ctx, 'v2', POLICY_SEARCH),
    params: { limit: 2 },
    data: { conditions: [{ field: 'policy_id', operator: 'eq', value: [policyId] }] },
  });
  failOnUpstreamErrors('updatePolicy', data);
  const policy = data.items.find((item) => (item.policy_id ?? item.id) === policyId);
  if (!policy) throw new Error(`${VENDOR} found none of the requested policies: ${policyId}`);
  return policy;
};

export const protectionActions: ConnectorSpec['actions'] = {
  createMalwareIndicators: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.createMalwareIndicators,
    input: CreateMalwareIndicatorsInputSchema,
    handler: async (ctx, input: CreateMalwareIndicatorsInput) => {
      const requested = input.indicators.map(({ hash }) => hash);
      const existing = await existingIndicators(ctx, requested);
      const conflicts = input.indicators.filter(({ hash, action }) => {
        const current = existing.get(hash.toLowerCase());
        return current !== undefined && current !== action;
      });
      if (conflicts.length > 0) {
        const list = conflicts
          .map(
            ({ hash, action }) =>
              `${hash} (exists as ${existing.get(hash.toLowerCase())}, requested ${action})`
          )
          .join(', ');
        throw new Error(
          `${VENDOR} already has these hashes with the other action: ${list}; nothing was created`
        );
      }
      const skipped = input.indicators
        .filter(({ hash }) => existing.has(hash.toLowerCase()))
        .map(({ hash }) => hash);
      const toCreate = input.indicators.filter(({ hash }) => !existing.has(hash.toLowerCase()));
      if (toCreate.length === 0) {
        return { requested, created: [], skipped, notFound: [], items: [] };
      }
      const { data } = await vendorRequest<{ items: Indicator[] }>(ctx, {
        method: 'POST',
        path: orgPath(ctx, 'v2', '/threats/management/indicators/malware/bulk'),
        data: {
          items: toCreate.map(({ hash, action, reason }) => ({
            hash,
            hash_type: 'sha1',
            action,
            ...(reason !== undefined ? { reason } : {}),
          })),
        },
      });
      // The bulk answer lists the indicators it created: a hash it does not list was not created.
      const confirmed = new Set(data.items.map(({ hash }) => hash?.toLowerCase()));
      const created = toCreate.filter(({ hash }) => confirmed.has(hash.toLowerCase()));
      const missing = toCreate.filter(({ hash }) => !confirmed.has(hash.toLowerCase()));
      if (missing.length > 0) {
        throw new Error(
          `${VENDOR} created ${created.length} of ${
            toCreate.length
          } indicators; not confirmed: ${missing.map(({ hash }) => hash).join(', ')}`
        );
      }
      return {
        requested,
        created: created.map(({ hash }) => hash),
        skipped,
        notFound: [],
        items: data.items,
      };
    },
  },

  searchMalwareIndicators: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.searchMalwareIndicators,
    input: SearchMalwareIndicatorsInputSchema,
    handler: async (ctx, input: SearchMalwareIndicatorsInput) =>
      searchPage(ctx, INDICATOR_SEARCH, input),
  },

  listPolicies: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listPolicies,
    input: ListPoliciesInputSchema,
    handler: async (ctx, input: ListPoliciesInput) => searchPage(ctx, POLICY_SEARCH, input),
  },

  updatePolicy: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updatePolicy,
    input: UpdatePolicyInputSchema,
    handler: async (ctx, input: UpdatePolicyInput) => {
      const { policyId, isEnabled } = input;
      const base = { requested: [policyId], notFound: [] as string[] };
      const policy = await findPolicy(ctx, policyId);
      if (policy.is_enabled === isEnabled) {
        return { ...base, outcome: 'skipped', skipped: [policyId], items: [policy] };
      }
      const { data } = await vendorRequest<{ items: Policy[] }>(ctx, {
        method: 'PATCH',
        path: orgPath(ctx, 'v2', '/threats/policies/bulk'),
        // Only the toggle is sent: no other policy field changes.
        data: { policies: [{ id: policyId, is_enabled: isEnabled }] },
      });
      // The bulk answer lists the policies it changed: report updated only for a confirmed change.
      const updated = data.items.find((item) => (item.policy_id ?? item.id) === policyId);
      if (updated?.is_enabled !== isEnabled) {
        throw new Error(
          `${VENDOR} did not confirm that policy ${policyId} is ${
            isEnabled ? 'enabled' : 'disabled'
          }`
        );
      }
      return { ...base, outcome: 'updated', skipped: [], items: data.items };
    },
  },
};
