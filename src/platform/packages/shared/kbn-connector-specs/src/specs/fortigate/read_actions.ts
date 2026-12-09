/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { encodeSegment, fgRequest, requireObjectName, toEnvelope, toListResult } from './client';
import { DEFAULT_LIST_COUNT } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import {
  ListAddressGroupsInputSchema,
  ListBannedIpsInputSchema,
  ListFirewallAddressesInputSchema,
  ListFirewallPoliciesInputSchema,
  ListUrlFilterEntriesInputSchema,
  ListVdomsInputSchema,
  TestConnectivityInputSchema,
} from './types';
import type {
  ListAddressGroupsInput,
  ListBannedIpsInput,
  ListFirewallAddressesInput,
  ListFirewallPoliciesInput,
  ListUrlFilterEntriesInput,
  ListVdomsInput,
  TestConnectivityInput,
} from './types';

/** The connectivity probe: the smallest read FortiOS documents end to end. Sent exactly once. */
export const runTestConnectivity = async (ctx: ActionContext, input: TestConnectivityInput) => {
  const body = await fgRequest(ctx, {
    action: 'testConnectivity',
    method: 'GET',
    path: '/cmdb/firewall/address',
    params: { count: 1, format: 'name' },
    vdom: input.vdom,
  });
  const envelope = toEnvelope(body);
  // A reachable host is not a working FortiGate: a captive portal or a login page can answer
  // 200 with HTML, and the body decides. Connected is reported only for a FortiOS envelope
  // that says success and carries the table the probe asked for.
  if (envelope.status !== 'success' || !Array.isArray(body.results) || envelope.serial === null) {
    throw new Error(
      'The address answered, but not with a FortiOS API response (no success envelope with a serial and a results list). Check that the FortiGate URL points at the management interface of the unit and not at a portal or proxy.'
    );
  }
  return {
    message: `Connected to FortiGate ${envelope.version ?? 'unit'} (build ${
      envelope.build ?? 'unknown'
    }) in virtual domain ${envelope.vdom ?? 'default'}`,
    ...envelope,
  };
};

export const readActions: ConnectorSpec['actions'] = {
  testConnectivity: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.testConnectivity,
    input: TestConnectivityInputSchema,
    handler: async (ctx, input: TestConnectivityInput) => runTestConnectivity(ctx, input),
  },

  listVdoms: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listVdoms,
    input: ListVdomsInputSchema,
    handler: async (ctx, input: ListVdomsInput) =>
      toListResult(
        await fgRequest(ctx, {
          action: 'listVdoms',
          method: 'GET',
          path: '/cmdb/system/vdom',
          params: {
            scope: input.scope,
            start: input.start,
            count: input.count ?? DEFAULT_LIST_COUNT,
          },
        }),
        input.start ?? 0,
        { count: input.count ?? DEFAULT_LIST_COUNT }
      ),
  },

  listFirewallAddresses: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listFirewallAddresses,
    input: ListFirewallAddressesInputSchema,
    handler: async (ctx, input: ListFirewallAddressesInput) => {
      const single = input.name !== undefined;
      // A caller's own count is always honoured; the default page size only applies to a
      // table listing, never to the lookup of one object.
      const pageCount = single ? input.count : (input.count ?? DEFAULT_LIST_COUNT);
      const path = single
        ? `/cmdb/firewall/address/${encodeSegment(
            requireObjectName(input.name as string, 'Address object name')
          )}`
        : '/cmdb/firewall/address';
      return toListResult(
        await fgRequest(ctx, {
          action: 'listFirewallAddresses',
          method: 'GET',
          path,
          params: {
            filter: input.filter,
            format: input.format,
            start: input.start,
            count: pageCount,
          },
          vdom: input.vdom,
        }),
        input.start ?? 0,
        { count: pageCount, singleObject: single }
      );
    },
  },

  listAddressGroups: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listAddressGroups,
    input: ListAddressGroupsInputSchema,
    handler: async (ctx, input: ListAddressGroupsInput) => {
      const single = input.name !== undefined;
      // A caller's own count is always honoured; the default page size only applies to a
      // table listing, never to the lookup of one object.
      const pageCount = single ? input.count : (input.count ?? DEFAULT_LIST_COUNT);
      const path = single
        ? `/cmdb/firewall/addrgrp/${encodeSegment(
            requireObjectName(input.name as string, 'Address group name')
          )}`
        : '/cmdb/firewall/addrgrp';
      return toListResult(
        await fgRequest(ctx, {
          action: 'listAddressGroups',
          method: 'GET',
          path,
          params: {
            filter: input.filter,
            format: input.format,
            start: input.start,
            count: pageCount,
          },
          vdom: input.vdom,
        }),
        input.start ?? 0,
        { count: pageCount, singleObject: single }
      );
    },
  },

  listFirewallPolicies: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listFirewallPolicies,
    input: ListFirewallPoliciesInputSchema,
    handler: async (ctx, input: ListFirewallPoliciesInput) => {
      const single = input.policyid !== undefined;
      // A caller's own count is always honoured; the default page size only applies to a
      // table listing, never to the lookup of one object.
      const pageCount = single ? input.count : (input.count ?? DEFAULT_LIST_COUNT);
      const path = single
        ? `/cmdb/firewall/policy/${encodeSegment(String(input.policyid))}`
        : '/cmdb/firewall/policy';
      return toListResult(
        await fgRequest(ctx, {
          action: 'listFirewallPolicies',
          method: 'GET',
          path,
          params: {
            filter: input.filter,
            format: input.format,
            start: input.start,
            count: pageCount,
          },
          vdom: input.vdom,
        }),
        input.start ?? 0,
        { count: pageCount, singleObject: single }
      );
    },
  },

  listBannedIps: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listBannedIps,
    input: ListBannedIpsInputSchema,
    handler: async (ctx, input: ListBannedIpsInput) => {
      const body = await fgRequest(ctx, {
        action: 'listBannedIps',
        method: 'GET',
        path: '/monitor/user/banned',
        vdom: input.vdom,
      });
      // The field names inside a ban entry are not documented by Fortinet, so every entry is
      // passed through exactly as the unit sent it and no key is read by the connector.
      // The unit sends its whole list in one answer, so the page is cut here.
      const all = Array.isArray(body.results) ? body.results : [];
      const start = input.start ?? 0;
      const results = all.slice(start, start + (input.count ?? DEFAULT_LIST_COUNT));
      const end = start + results.length;
      return {
        results,
        count: results.length,
        matchedCount: all.length,
        limitReached: end < all.length,
        nextStart: end < all.length ? end : null,
        ...toEnvelope(body),
      };
    },
  },

  listUrlFilterEntries: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listUrlFilterEntries,
    input: ListUrlFilterEntriesInputSchema,
    handler: async (ctx, input: ListUrlFilterEntriesInput) => {
      const single = input.urlFilterId !== undefined;
      // A caller's own count is always honoured; the default page size only applies to a
      // table listing, never to the lookup of one object.
      const pageCount = single ? input.count : (input.count ?? DEFAULT_LIST_COUNT);
      const path = single
        ? `/cmdb/webfilter/urlfilter/${encodeSegment(String(input.urlFilterId))}`
        : '/cmdb/webfilter/urlfilter';
      return toListResult(
        await fgRequest(ctx, {
          action: 'listUrlFilterEntries',
          method: 'GET',
          path,
          params: {
            filter: input.filter,
            start: input.start,
            count: pageCount,
          },
          vdom: input.vdom,
        }),
        input.start ?? 0,
        { count: pageCount, singleObject: single }
      );
    },
  },
};
