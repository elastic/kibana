/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import type { Params } from './client';
import { apiUrl, compact } from './client';
import type { ReportingRegion } from './constants';
import { DEFAULT_REPORTING_REGION, reportsPath, VENDOR } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  ListActivityInput,
  ListUsersInput,
  SummaryInput,
  TopCategoriesInput,
  TopReportInput,
} from './types';
import {
  ListActivityInputSchema,
  ListUsersInputSchema,
  SummaryInputSchema,
  TopCategoriesInputSchema,
  TopReportInputSchema,
} from './types';

type ReportFilterInput = SummaryInput & { urls?: string };

/** The report query: the time range and the filters the caller gave, under the vendor's names. */
const reportParams = (input: ReportFilterInput): Params => ({
  from: input.from,
  to: input.to,
  domains: input.domains,
  urls: input.urls,
  ip: input.ip,
  identityids: input.identityIds,
  verdict: input.verdict,
  categories: input.categories,
  threats: input.threats,
});

/** The configured reporting data region; connectors saved before the setting existed use us. */
const getReportingRegion = (ctx: ActionContext): ReportingRegion =>
  (ctx.config?.reportingRegion as ReportingRegion | undefined) ?? DEFAULT_REPORTING_REGION;

const getReport = async (ctx: ActionContext, path: string, params: Params): Promise<unknown> => {
  const region = getReportingRegion(ctx);
  try {
    const { data } = await ctx.client.get(apiUrl(ctx, `${reportsPath(region)}${path}`), {
      params: compact(params),
      // Secure Access redirects a report request for another data region to a different host, and
      // the client drops the Authorization header on a cross-host redirect (the vendor then answers
      // 403). Read the configured region directly and report a redirect instead of following it.
      maxRedirects: 0,
    });
    return data;
  } catch (error) {
    const status = isAxiosError(error) ? error.response?.status : undefined;
    if (isAxiosError(error) && status !== undefined && status >= 300 && status < 400) {
      error.message = `${VENDOR} redirected the report request: the organization's report data is not in the ${region} reporting data region. Set the connector's Reporting data region to the Data Storage location in Secure Access (Admin, Log Management). ${error.message}`;
    }
    throw error;
  }
};

const getTopReport = (ctx: ActionContext, path: string, input: TopReportInput) =>
  getReport(ctx, path, { ...reportParams(input), limit: input.limit, offset: input.offset });

export const reportActions: ConnectorSpec['actions'] = {
  listActivity: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listActivity,
    input: ListActivityInputSchema,
    handler: async (ctx, input: ListActivityInput) => {
      const unsupported = [
        input.type === 'firewall' && input.domains !== undefined ? 'domains' : undefined,
        input.type === 'firewall' && input.threats !== undefined ? 'threats' : undefined,
        input.type !== 'proxy' && input.urls !== undefined ? 'urls' : undefined,
      ].filter((name): name is string => name !== undefined);
      if (unsupported.length > 0) {
        throw new Error(
          `listActivity: ${unsupported.join(', ')} cannot be used with type ${input.type}`
        );
      }
      return getReport(ctx, `/activity/${input.type}`, {
        ...reportParams(input),
        limit: input.limit,
        offset: input.offset,
      });
    },
  },

  listTopThreats: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listTopThreats,
    input: TopReportInputSchema,
    handler: async (ctx, input: TopReportInput) => getTopReport(ctx, '/top-threats', input),
  },

  listTopDestinations: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listTopDestinations,
    input: TopReportInputSchema,
    handler: async (ctx, input: TopReportInput) => getTopReport(ctx, '/top-destinations', input),
  },

  listTopIdentities: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listTopIdentities,
    input: TopReportInputSchema,
    handler: async (ctx, input: TopReportInput) => getTopReport(ctx, '/top-identities', input),
  },

  listTopCategories: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listTopCategories,
    input: TopCategoriesInputSchema,
    handler: async (ctx, input: TopCategoriesInput) =>
      getReport(ctx, '/top-categories', { ...reportParams(input), offset: input.offset }),
  },

  getSummary: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getSummary,
    input: SummaryInputSchema,
    handler: async (ctx, input: SummaryInput) => getReport(ctx, '/summary', reportParams(input)),
  },

  listUsers: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listUsers,
    input: ListUsersInputSchema,
    handler: async (ctx, input: ListUsersInput) =>
      getReport(ctx, '/identities', {
        limit: input.limit,
        offset: input.offset,
        search: input.search,
        identitytypes: input.identityTypes,
      }),
  },
};
