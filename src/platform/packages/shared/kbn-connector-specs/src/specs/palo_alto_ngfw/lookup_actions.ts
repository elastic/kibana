/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import {
  asObject,
  entryXpath,
  getEntry,
  jobIdOf,
  listConfigWindow,
  opRequest,
  panosRequest,
  requireFirewallTarget,
  scopeParams,
  vsysParam,
  writeResult,
  xmlEscape,
} from './client';
import { DEFAULT_APPLICATIONS, DEFAULT_NLOGS, PREDEFINED_APPLICATION_XPATH } from './constants';
import {
  ListApplicationsInputSchema,
  QueryTrafficLogsInputSchema,
  SecurityPolicyMatchInputSchema,
} from './job_types';
import type {
  ListApplicationsInput,
  QueryTrafficLogsInput,
  SecurityPolicyMatchInput,
} from './job_types';

/**
 * True when the filter cannot leave the group it is put in: every parenthesis outside a quoted
 * value closes in order, no quoted value holds a parenthesis, and no quote is left open. Quoted
 * parentheses are refused because the device could read them as text while a count would not.
 */
const isSelfContained = (query: string): boolean => {
  let depth = 0;
  let quote: string | undefined;
  for (const char of query) {
    if (quote !== undefined) {
      if (char === quote) quote = undefined;
      else if (char === '(' || char === ')') return false;
    } else if (char === "'" || char === '"') {
      quote = char;
    } else if (char === '(') {
      depth++;
    } else if (char === ')' && --depth < 0) {
      return false;
    }
  }
  return depth === 0 && quote === undefined;
};

/**
 * The traffic log filter of a firewall connection, limited to its virtual system: the caller
 * filter, when there is one, is joined with (vsys eq <vsys>). On Panorama the caller filter is sent
 * as it is.
 */
const scopedLogQuery = (ctx: ActionContext, query?: string): string | undefined => {
  const { vsys } = vsysParam(ctx);
  if (vsys === undefined) return query;
  if (query === undefined) return `(vsys eq ${vsys})`;
  if (!isSelfContained(query)) {
    throw new Error(
      'queryTrafficLogs: query has unbalanced parentheses, a parenthesis inside a quoted value or an open quote, so it cannot be limited to the virtual system of the connection; no request was sent.'
    );
  }
  return `(vsys eq ${vsys}) and (${query})`;
};

const optionalXml = (tag: string, value?: string): string =>
  value === undefined ? '' : `<${tag}>${xmlEscape(value)}</${tag}>`;

export const lookupActions: ConnectorSpec['actions'] = {
  securityPolicyMatch: {
    isTool: true,
    scope: 'read',
    description:
      'Test which security rule(s) a flow matches on the running configuration (after commit and push). source, destination, protocol and destinationPort are required. On Panorama it runs on the managed firewall named by the connection; on a firewall in the virtual system of the connection. Returns rules as the device answers.',
    input: SecurityPolicyMatchInputSchema,
    handler: async (ctx, input: SecurityPolicyMatchInput) => {
      requireFirewallTarget(ctx, 'securityPolicyMatch');
      const cmd =
        '<test><security-policy-match>' +
        optionalXml('source', input.source) +
        optionalXml('destination', input.destination) +
        `<protocol>${xmlEscape(String(input.protocol))}</protocol>` +
        `<destination-port>${xmlEscape(String(input.destinationPort))}</destination-port>` +
        optionalXml('application', input.application) +
        optionalXml('category', input.category) +
        optionalXml('source-user', input.sourceUser) +
        optionalXml('from', input.fromZone) +
        optionalXml('to', input.toZone) +
        (input.showAll ? '<show-all>yes</show-all>' : '') +
        '</security-policy-match></test>';
      const response = await opRequest(ctx, 'securityPolicyMatch', cmd, scopeParams(ctx));
      const result = asObject(response.result);
      return { rules: result.rules ?? null };
    },
  },

  listApplications: {
    isTool: true,
    scope: 'read',
    description:
      'Read the predefined App-ID applications. Pass name to read one application (recommended: the full list has thousands of entries). Returns entry[]; without name at most limit entries (default 10, at most 200) from offset and truncated, true when more applications follow.',
    input: ListApplicationsInputSchema,
    handler: async (ctx, input: ListApplicationsInput) => {
      if (input.name) {
        const entry = await getEntry(
          ctx,
          'listApplications',
          entryXpath(PREDEFINED_APPLICATION_XPATH, input.name)
        );
        return { entry: entry ? [entry] : [] };
      }
      // The whole list is larger than the response limit: the device returns only the window.
      return listConfigWindow(
        ctx,
        'listApplications',
        PREDEFINED_APPLICATION_XPATH,
        input,
        DEFAULT_APPLICATIONS
      );
    },
  },

  queryTrafficLogs: {
    isTool: true,
    scope: 'read',
    description:
      'Query traffic logs in two calls: without jobId it starts a query and returns jobId; with jobId it returns job.status and, when FIN, log.logs.entry[]. query is a PAN-OS filter, for example (addr.src in 192.0.2.10); on a firewall connection the connector limits it to the virtual system of the connection and refuses a query with unbalanced parentheses, a parenthesis inside a quoted value or an open quote; nlogs 1-50 (default 10); skip for the next batch.',
    input: QueryTrafficLogsInputSchema,
    handler: async (ctx, input: QueryTrafficLogsInput) => {
      if (input.jobId !== undefined) {
        if (
          input.query !== undefined ||
          input.nlogs !== undefined ||
          input.skip !== undefined ||
          input.dir !== undefined
        ) {
          throw new Error(
            'queryTrafficLogs: with jobId send no query, nlogs, skip or dir (they belong to the first call); no request was sent.'
          );
        }
        const response = await panosRequest(ctx, {
          action: 'queryTrafficLogs',
          query: { type: 'log', action: 'get' },
          form: { 'job-id': input.jobId },
        });
        const result = asObject(response.result);
        return {
          jobId: input.jobId,
          job: asObject(result.job),
          log: asObject(result.log),
        };
      }
      const response = await panosRequest(ctx, {
        action: 'queryTrafficLogs',
        query: { type: 'log', 'log-type': 'traffic' },
        form: {
          query: scopedLogQuery(ctx, input.query),
          nlogs: String(input.nlogs ?? DEFAULT_NLOGS),
          skip: String(input.skip ?? 0),
          dir: input.dir ?? 'backward',
        },
      });
      return { ...writeResult(response), jobId: jobIdOf(response) ?? null };
    },
  },
};
