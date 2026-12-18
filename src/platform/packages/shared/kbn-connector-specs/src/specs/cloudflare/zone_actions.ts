/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import {
  API_BASE,
  resolveAccountId,
  resolveZoneId,
  zonePath,
  type CloudflareEnvelope,
} from './client';
import {
  CreateDnsRecordInputSchema,
  DeleteDnsRecordInputSchema,
  GetFirewallEventsInputSchema,
  GetZoneSecurityLevelInputSchema,
  ListDnsRecordsInputSchema,
  ListZonesInputSchema,
  PurgeCacheInputSchema,
  SetZoneSecurityLevelInputSchema,
  UpdateDnsRecordInputSchema,
  type CreateDnsRecordInput,
  type DeleteDnsRecordInput,
  type GetFirewallEventsInput,
  type GetZoneSecurityLevelInput,
  type ListDnsRecordsInput,
  type ListZonesInput,
  type PurgeCacheInput,
  type SetZoneSecurityLevelInput,
  type UpdateDnsRecordInput,
} from './zone_types';

/** GraphQL Analytics query of firewallEventsAdaptive; the limit is a validated integer. */
export const firewallEventsQuery = (limit: number): string =>
  [
    'query ListFirewallEvents($zoneTag: string, $filter: FirewallEventsAdaptiveFilter_InputObject) {',
    '  viewer {',
    '    zones(filter: { zoneTag: $zoneTag }) {',
    `      firewallEventsAdaptive(filter: $filter, limit: ${limit}, orderBy: [datetime_DESC]) {`,
    '        action clientAsn clientCountryName clientIP clientRequestPath clientRequestQuery',
    '        datetime source userAgent ruleId rayName',
    '      }',
    '    }',
    '  }',
    '}',
  ].join('\n');

const securityLevelPath = (zoneId: string) => `${zonePath(zoneId)}/settings/security_level`;

const ROUTING_KEYS = new Set(['zoneId', 'recordId']);

/** The DNS record fields the caller gave, without the routing ids. */
const dnsBody = (input: Partial<CreateDnsRecordInput>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(input).filter(([key, value]) => !ROUTING_KEYS.has(key) && value !== undefined)
  );

export const zoneActions: ConnectorSpec['actions'] = {
  getFirewallEvents: {
    isTool: true,
    scope: 'read',
    description:
      'Read WAF and firewall events of a zone in a time range, newest first: action, rule id, source, client IP, ASN, country, path, query, user agent. Optional filters: action, clientIp.',
    input: GetFirewallEventsInputSchema,
    handler: async (ctx, input: GetFirewallEventsInput) => {
      const zoneId = resolveZoneId(ctx, 'getFirewallEvents', input.zoneId);
      const response = await ctx.client.post<{
        data?: unknown;
        errors?: Array<{ message?: string }> | null;
      }>(`${API_BASE}/graphql`, {
        query: firewallEventsQuery(input.limit),
        variables: {
          zoneTag: zoneId,
          filter: {
            datetime_geq: input.datetimeStart,
            datetime_leq: input.datetimeEnd,
            ...(input.action !== undefined ? { action: input.action } : {}),
            ...(input.clientIp !== undefined ? { clientIP: input.clientIp } : {}),
          },
        },
      });
      const errors = response.data?.errors;
      if (Array.isArray(errors) && errors.length > 0) {
        throw new Error(`getFirewallEvents: ${errors[0]?.message ?? 'GraphQL error'}`);
      }
      return response.data;
    },
  },

  purgeCache: {
    isTool: false,
    scope: 'destroy',
    description:
      'Purge cached content of a zone by exactly one of files, tags, hosts, prefixes or purgeEverything true. Cloudflare accepts the purge and evicts asynchronously.',
    input: PurgeCacheInputSchema,
    handler: async (ctx, input: PurgeCacheInput) => {
      const zoneId = resolveZoneId(ctx, 'purgeCache', input.zoneId);
      const body = input.purgeEverything
        ? { purge_everything: true }
        : input.files
          ? { files: input.files }
          : input.tags
            ? { tags: input.tags }
            : input.hosts
              ? { hosts: input.hosts }
              : { prefixes: input.prefixes };
      const response = await ctx.client.post<CloudflareEnvelope>(
        `${zonePath(zoneId)}/purge_cache`,
        body
      );
      return response.data;
    },
  },

  listZones: {
    isTool: true,
    scope: 'read',
    description:
      "List the account's zones (id, name, status), one page per call, optionally by exact domain name. Use it to find the zoneId other actions take.",
    input: ListZonesInputSchema,
    handler: async (ctx, input: ListZonesInput) => {
      const response = await ctx.client.get<CloudflareEnvelope>(`${API_BASE}/zones`, {
        params: {
          name: input.name,
          'account.id': resolveAccountId(ctx, 'listZones', input.accountId),
          page: input.page,
          per_page: input.perPage,
        },
      });
      return response.data;
    },
  },

  createDnsRecord: {
    isTool: false,
    scope: 'write',
    description:
      'Create a DNS record in a zone (type, name, content or data, TTL, proxied, comment, priority, tags). Returns the record id.',
    input: CreateDnsRecordInputSchema,
    handler: async (ctx, input: CreateDnsRecordInput) => {
      const zoneId = resolveZoneId(ctx, 'createDnsRecord', input.zoneId);
      const response = await ctx.client.post<CloudflareEnvelope>(
        `${zonePath(zoneId)}/dns_records`,
        dnsBody(input)
      );
      return response.data;
    },
  },

  updateDnsRecord: {
    isTool: false,
    scope: 'destroy',
    description:
      'Update a DNS record by id; only the fields given change. Returns the updated record.',
    input: UpdateDnsRecordInputSchema,
    handler: async (ctx, input: UpdateDnsRecordInput) => {
      const zoneId = resolveZoneId(ctx, 'updateDnsRecord', input.zoneId);
      const response = await ctx.client.patch<CloudflareEnvelope>(
        `${zonePath(zoneId)}/dns_records/${encodeURIComponent(input.recordId)}`,
        dnsBody(input)
      );
      return response.data;
    },
  },

  deleteDnsRecord: {
    isTool: false,
    scope: 'destroy',
    description: 'Delete a DNS record by id. Returns the id of the deleted record.',
    input: DeleteDnsRecordInputSchema,
    handler: async (ctx, input: DeleteDnsRecordInput) => {
      const zoneId = resolveZoneId(ctx, 'deleteDnsRecord', input.zoneId);
      const response = await ctx.client.delete<CloudflareEnvelope>(
        `${zonePath(zoneId)}/dns_records/${encodeURIComponent(input.recordId)}`
      );
      return response.data;
    },
  },

  listDnsRecords: {
    isTool: true,
    scope: 'read',
    description:
      'List DNS records of a zone, one page per call, optionally by exact name and type. Use it to find a record id.',
    input: ListDnsRecordsInputSchema,
    handler: async (ctx, input: ListDnsRecordsInput) => {
      const zoneId = resolveZoneId(ctx, 'listDnsRecords', input.zoneId);
      const response = await ctx.client.get<CloudflareEnvelope>(`${zonePath(zoneId)}/dns_records`, {
        params: {
          'name.exact': input.name,
          type: input.type,
          page: input.page,
          per_page: input.perPage,
        },
      });
      return response.data;
    },
  },

  setZoneSecurityLevel: {
    isTool: false,
    scope: 'destroy',
    description:
      'Set the zone security level (off, essentially_off, low, medium, high, under_attack). Read it first with getZoneSecurityLevel to restore it later.',
    input: SetZoneSecurityLevelInputSchema,
    handler: async (ctx, input: SetZoneSecurityLevelInput) => {
      const zoneId = resolveZoneId(ctx, 'setZoneSecurityLevel', input.zoneId);
      const response = await ctx.client.patch<CloudflareEnvelope>(securityLevelPath(zoneId), {
        value: input.level,
      });
      return response.data;
    },
  },

  getZoneSecurityLevel: {
    isTool: true,
    scope: 'read',
    description:
      'Read the zone security level (off, essentially_off, low, medium, high or under_attack).',
    input: GetZoneSecurityLevelInputSchema,
    handler: async (ctx, input: GetZoneSecurityLevelInput) => {
      const zoneId = resolveZoneId(ctx, 'getZoneSecurityLevel', input.zoneId);
      const response = await ctx.client.get<CloudflareEnvelope>(securityLevelPath(zoneId));
      return response.data;
    },
  },
};
