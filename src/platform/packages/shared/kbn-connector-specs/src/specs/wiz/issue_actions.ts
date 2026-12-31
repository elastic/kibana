/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { addComment, updateIssue, wizRequest } from './client';
import { GET_ISSUE, LIST_ISSUES } from './queries';
import type {
  AddIssueNoteInput,
  IssueIdInput,
  ListIssuesInput,
  RejectIssueInput,
  ResolveIssueInput,
  SetIssueDueDateInput,
} from './types';
import {
  AddIssueNoteInputSchema,
  IssueIdInputSchema,
  ListIssuesInputSchema,
  RejectIssueInputSchema,
  ResolveIssueInputSchema,
  SetIssueDueDateInputSchema,
} from './types';

export const issueActions: ConnectorSpec['actions'] = {
  listIssues: {
    isTool: true,
    scope: 'read',
    description:
      'List Wiz issues (posture findings, toxic combinations and threat detections), filtered by severity, status, project, type or affected resource. All filters are optional. Returns nodes[] with status, severity, due date, affected resource and rule names, plus pageInfo and totalCount; page with first and after. Use getIssue for the evidence and rule guidance of one issue. To list only threats, use listThreats.',
    input: ListIssuesInputSchema,
    handler: async (ctx, input: ListIssuesInput) => {
      const { severity, status, projectIds, types, resourceId, first, after } = input;
      const data = await wizRequest<{ issuesV2: unknown }>(ctx, 'listIssues', LIST_ISSUES, {
        filterBy: {
          severity,
          status,
          project: projectIds,
          type: types,
          relatedEntity: resourceId ? { ids: [resourceId] } : undefined,
        },
        first,
        after,
      });
      return data.issuesV2;
    },
  },

  getIssue: {
    isTool: true,
    scope: 'read',
    description:
      'Get one Wiz issue by id, with its description, the control or rule behind it (with guidance), the affected resource, linked tickets and the first 20 evidence records. For a threat detection, getThreat returns the actors and resources.',
    input: IssueIdInputSchema,
    handler: async (ctx, input: IssueIdInput) =>
      wizRequest(ctx, 'getIssue', GET_ISSUE, { id: input.issueId }),
  },

  setIssueInProgress: {
    isTool: false,
    scope: 'destroy',
    description:
      'Set a Wiz issue to IN_PROGRESS. Changes data in Wiz. It changes only the status, not the assignee. Returns the issue id and its new status.',
    input: IssueIdInputSchema,
    handler: async (ctx, input: IssueIdInput) =>
      updateIssue(ctx, 'setIssueInProgress', input.issueId, { status: 'IN_PROGRESS' }),
  },

  resolveIssue: {
    isTool: false,
    scope: 'destroy',
    description:
      'Set a Wiz issue to RESOLVED with a resolution reason and an optional note. Changes data in Wiz. Threat detections are the supported case: Wiz may refuse other issue types, and its error is returned. To dismiss a posture issue use rejectIssue. Resolving again without a resolutionNote removes the stored note.',
    input: ResolveIssueInputSchema,
    handler: async (ctx, input: ResolveIssueInput) => {
      const { issueId, resolutionReason, resolutionNote } = input;
      return updateIssue(ctx, 'resolveIssue', issueId, {
        status: 'RESOLVED',
        resolutionReason,
        resolutionNote,
      });
    },
  },

  reopenIssue: {
    isTool: false,
    scope: 'destroy',
    description:
      'Set a resolved or rejected Wiz issue back to OPEN. Changes data in Wiz. Returns the issue id and its new status.',
    input: IssueIdInputSchema,
    handler: async (ctx, input: IssueIdInput) =>
      updateIssue(ctx, 'reopenIssue', input.issueId, { status: 'OPEN' }),
  },

  rejectIssue: {
    isTool: false,
    scope: 'destroy',
    description:
      'Reject a Wiz issue as FALSE_POSITIVE, EXCEPTION (accepted risk) or WONT_FIX, with an optional comment and an optional expiry date. Changes data in Wiz. Wiz can refuse to reject a threat detection, and its error is returned; use resolveThreat for those.',
    input: RejectIssueInputSchema,
    handler: async (ctx, input: RejectIssueInput) => {
      const { issueId, resolutionReason, resolutionNote, expiresAt } = input;
      return updateIssue(ctx, 'rejectIssue', issueId, {
        status: 'REJECTED',
        resolutionReason,
        resolutionNote,
        rejectionExpiredAt: expiresAt,
      });
    },
  },

  setIssueDueDate: {
    isTool: false,
    scope: 'destroy',
    description:
      'Set or replace the due date of a Wiz issue. Changes data in Wiz. A due date cannot be cleared with this action. Returns the issue id and its due date.',
    input: SetIssueDueDateInputSchema,
    handler: async (ctx, input: SetIssueDueDateInput) =>
      updateIssue(ctx, 'setIssueDueDate', input.issueId, { dueAt: input.dueAt }),
  },

  addIssueNote: {
    isTool: false,
    scope: 'write',
    description:
      'Add a note to a Wiz issue as a comment. Changes data in Wiz. Every call adds another comment, and the connector cannot delete one. Returns the comment thread id.',
    input: AddIssueNoteInputSchema,
    handler: async (ctx, input: AddIssueNoteInput) =>
      addComment(ctx, 'addIssueNote', input.issueId, input.note),
  },
};
