/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { pushFilter, readPage, xdrPost, xdrRequest } from './client';
import type { Filter } from './client';
import {
  GetCaseArtifactsInputSchema,
  GetCaseDetailsInputSchema,
  GetCasesInputSchema,
  GetIssuesInputSchema,
} from './types';
import type {
  GetCaseArtifactsInput,
  GetCaseDetailsInput,
  GetCasesInput,
  GetIssuesInput,
} from './types';

interface SearchBody {
  reply?: { TOTAL_COUNT?: number; FILTER_COUNT?: number; DATA?: unknown[] };
}

const sortOf = (field?: string, order?: string) =>
  field ? { sort: { field, keyword: order ?? 'desc' } } : {};

const search = async (
  ctx: ActionContext,
  path: string,
  requestData: Record<string, unknown>,
  { searchFrom, maxResults }: { searchFrom: number; maxResults: number }
) => {
  const page = await readPage<SearchBody>(ctx, {
    path,
    requestData,
    searchFrom,
    maxResults,
    itemsOf: (body) => body.reply?.DATA,
    totalOf: (body) => body.reply?.FILTER_COUNT,
  });
  return {
    nextSearchFrom: page.nextSearchFrom,
    reply: {
      TOTAL_COUNT: page.body?.reply?.TOTAL_COUNT,
      FILTER_COUNT: page.body?.reply?.FILTER_COUNT,
      DATA: page.items,
    },
  };
};

const getCaseDetails = async (ctx: ActionContext, { caseId }: GetCaseDetailsInput) => {
  const found = await xdrPost<SearchBody>(ctx, '/case/search', {
    filters: [{ field: 'case_id', operator: 'in', value: [caseId] }],
    search_from: 0,
    search_to: 1,
  });
  const caseRecord = found.reply?.DATA?.[0];
  return caseRecord ? { found: true, case: caseRecord } : { found: false, caseId };
};

export const caseActions: ConnectorSpec['actions'] = {
  getCases: {
    isTool: true,
    scope: 'read',
    description:
      'Search cases by id, status, severity, creation or modification time. Returns reply.DATA[] (case_id, case_name, severity, status_progress, issue_ids, assigned_user_mail) with TOTAL_COUNT and FILTER_COUNT, and nextSearchFrom for the next page.',
    input: GetCasesInputSchema,
    handler: async (ctx, input: GetCasesInput) => {
      const filters: Filter[] = [];
      pushFilter(filters, 'case_id', 'in', input.caseId !== undefined ? [input.caseId] : undefined);
      pushFilter(filters, 'status_progress', 'in', input.status);
      pushFilter(filters, 'severity', 'in', input.severity);
      pushFilter(filters, 'creation_time', 'gte', input.createdAfter);
      pushFilter(filters, 'creation_time', 'lte', input.createdBefore);
      pushFilter(filters, 'modification_time', 'gte', input.modifiedAfter);
      pushFilter(filters, 'modification_time', 'lte', input.modifiedBefore);
      return search(
        ctx,
        '/case/search',
        { filters, ...sortOf(input.sortField, input.sortOrder) },
        input
      );
    },
  },
  getCaseDetails: {
    isTool: true,
    scope: 'read',
    description:
      'Get one case by case id. Returns found and the case, whose issue_ids go to getIssues (ids); found is false for an unknown case id. Artifacts come from getCaseArtifacts.',
    input: GetCaseDetailsInputSchema,
    handler: async (ctx, input: GetCaseDetailsInput) => getCaseDetails(ctx, input),
  },
  getCaseArtifacts: {
    isTool: true,
    scope: 'read',
    description:
      'Get the file and network artifacts of one case. Returns case_id, file_artifacts and network_artifacts, each with DATA[] (for files: file_name, file_sha256, file_wildfire_verdict, is_malicious) and TOTAL_COUNT.',
    input: GetCaseArtifactsInputSchema,
    handler: async (ctx, { caseId }: GetCaseArtifactsInput) => {
      // Cortex XDR answers with a list that holds the entry of the requested case.
      const data = await xdrRequest(ctx, { method: 'GET', path: `/case/artifacts/${caseId}/` });
      return Array.isArray(data) ? (data[0] ?? null) : data;
    },
  },
  getIssues: {
    isTool: true,
    scope: 'read',
    description:
      'Search issues by id, detection method, severity, status or insert time. Returns reply.DATA[] with TOTAL_COUNT and FILTER_COUNT, and nextSearchFrom for the next page.',
    input: GetIssuesInputSchema,
    handler: async (ctx, input: GetIssuesInput) => {
      const filters: Filter[] = [];
      pushFilter(filters, 'id', 'in', input.ids);
      pushFilter(filters, 'severity', 'in', input.severity);
      pushFilter(filters, 'detection.method', 'in', input.detectionMethod);
      pushFilter(filters, 'status.progress', 'in', input.status);
      pushFilter(filters, '_insert_time', 'gte', input.insertedAfter);
      pushFilter(filters, '_insert_time', 'lte', input.insertedBefore);
      return search(
        ctx,
        '/issue/search',
        {
          filters,
          include_evidences: input.includeEvidences,
          ...sortOf(input.sortField, input.sortOrder),
        },
        input
      );
    },
  },
};
