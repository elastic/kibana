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
import { PAGE_SIZE } from './constants';
import { GetCaseDetailsInputSchema, GetCasesInputSchema, GetIssuesInputSchema } from './types';
import type { GetCaseDetailsInput, GetCasesInput, GetIssuesInput } from './types';

interface SearchBody {
  reply?: { TOTAL_COUNT?: number; FILTER_COUNT?: number; DATA?: unknown[] };
}

interface CaseRecord {
  case_id?: number;
  issue_ids?: number[];
  [key: string]: unknown;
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
  const caseRecord = found.reply?.DATA?.[0] as CaseRecord | undefined;
  if (!caseRecord) {
    return { found: false, caseId };
  }
  const errors: Array<{ part: 'artifacts' | 'issues'; message: string }> = [];
  let artifacts: unknown = null;
  try {
    const data = await xdrRequest(ctx, {
      method: 'GET',
      path: `/case/artifacts/${encodeURIComponent(String(caseId))}/`,
    });
    artifacts = Array.isArray(data) ? (data[0] ?? null) : data;
  } catch (error) {
    errors.push({ part: 'artifacts', message: (error as Error).message });
  }
  const issueIds = Array.isArray(caseRecord.issue_ids) ? caseRecord.issue_ids : [];
  let issues: unknown[] = [];
  if (issueIds.length > 0) {
    try {
      const body = await xdrPost<SearchBody>(ctx, '/issue/search', {
        filters: [{ field: 'id', operator: 'in', value: issueIds.slice(0, PAGE_SIZE) }],
        search_from: 0,
        search_to: PAGE_SIZE,
      });
      issues = body.reply?.DATA ?? [];
    } catch (error) {
      errors.push({ part: 'issues', message: (error as Error).message });
    }
  }
  return {
    found: true,
    case: caseRecord,
    artifacts,
    issues,
    issuesTruncated: issueIds.length > PAGE_SIZE,
    errors,
  };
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
      'Get one case with its file and network artifacts and its issues (up to 100). found is false for an unknown case id; parts that could not be read are listed in errors.',
    input: GetCaseDetailsInputSchema,
    handler: async (ctx, input: GetCaseDetailsInput) => getCaseDetails(ctx, input),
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
