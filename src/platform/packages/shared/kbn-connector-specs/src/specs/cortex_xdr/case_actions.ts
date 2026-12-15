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
  UpdateCaseInputSchema,
  UpdateIssueInputSchema,
} from './types';
import type {
  GetCaseArtifactsInput,
  GetCaseDetailsInput,
  GetCasesInput,
  GetIssuesInput,
  UpdateCaseInput,
  UpdateIssueInput,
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

/** update_data with the fields that were given (undefined is never sent). */
const definedFields = (fields: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

const updateCase = async (ctx: ActionContext, input: UpdateCaseInput) => {
  const updateData = definedFields({
    status_progress: input.status,
    resolve_reason: input.resolveReason,
    resolve_comment: input.resolveComment,
    user_severity: input.userSeverity,
    assigned_user: input.assignedUser,
    notes: input.notes,
  });
  await xdrRequest(ctx, {
    path: `/case/update/${input.caseId}`,
    body: { request_data: { update_data: updateData } },
    stateChanging: { action: 'updateCase', check: 'getCases' },
  });
  return { success: true, caseId: input.caseId, updatedFields: Object.keys(updateData) };
};

interface IssueResult {
  issueId: number;
  outcome: 'updated' | 'failed' | 'uncertain' | 'notAttempted';
  status?: number;
  error?: string;
}

/** An HTTP 5xx or a request without an answer may already have been applied; a 4xx was refused. */
const mayHaveApplied = (error: unknown): boolean => {
  const status = (error as { response?: { status?: number } }).response?.status;
  return status === undefined || status >= 500;
};

/**
 * One request per issue id, one after another (the API has no bulk route). The first failure
 * stops the loop and the results so far are returned: an HTTP 4xx is failed (not changed), an
 * HTTP 5xx or no answer is uncertain (it may have been applied). When the first request fails its
 * error is thrown: after a 4xx nothing was changed; after a 5xx or no answer the update may have
 * been applied, and the message says so.
 */
const updateIssues = async (ctx: ActionContext, input: UpdateIssueInput) => {
  const updateData = definedFields({
    status: input.status,
    severity: input.severity,
    status_resolution_reason: input.resolutionReason,
    status_resolution_comment: input.resolutionComment,
  });
  const ids = [...new Set(input.issueIds)];
  const results: IssueResult[] = [];
  for (const issueId of ids) {
    if (results.some((result) => result.outcome === 'failed' || result.outcome === 'uncertain')) {
      results.push({ issueId, outcome: 'notAttempted' });
      continue;
    }
    try {
      await xdrRequest(ctx, {
        path: `/issue/${issueId}`,
        body: { request_data: { update_data: updateData } },
        stateChanging: { action: 'updateIssue', check: 'getIssues' },
      });
      results.push({ issueId, outcome: 'updated' });
    } catch (error) {
      if (results.length === 0) throw error;
      const status = (error as { response?: { status?: number } }).response?.status;
      results.push({
        issueId,
        outcome: mayHaveApplied(error) ? 'uncertain' : 'failed',
        ...(status !== undefined ? { status } : {}),
        error: (error as Error).message,
      });
    }
  }
  const idsWith = (outcome: IssueResult['outcome']) =>
    results.filter((result) => result.outcome === outcome).map((result) => result.issueId);
  return {
    results,
    succeeded: idsWith('updated'),
    failed: idsWith('failed'),
    uncertain: idsWith('uncertain'),
    notAttempted: idsWith('notAttempted'),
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
  updateCase: {
    isTool: true,
    scope: 'destroy',
    description:
      'Update one case: status (New, In Progress, Resolved or a custom status), manual severity, assignee email or notes; resolving needs resolveReason. Returns success with the fields sent.',
    input: UpdateCaseInputSchema,
    handler: async (ctx, input: UpdateCaseInput) => updateCase(ctx, input),
  },
  updateIssue: {
    isTool: true,
    scope: 'destroy',
    description:
      'Update the status, severity or resolution of 1 to 50 issues, one request per id in order. Stops at the first failure and returns succeeded, failed (HTTP 4xx, not changed), uncertain (HTTP 5xx or no answer, may have been applied: check getIssues before sending it again) and notAttempted ids; throws when the first update fails.',
    input: UpdateIssueInputSchema,
    handler: async (ctx, input: UpdateIssueInput) => updateIssues(ctx, input),
  },
};
