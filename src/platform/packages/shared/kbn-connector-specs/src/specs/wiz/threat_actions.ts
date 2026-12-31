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
import { GET_THREAT, LIST_THREATS } from './queries';
import type {
  AddThreatCommentInput,
  ListThreatsInput,
  ResolveThreatInput,
  ThreatIdInput,
} from './types';
import {
  AddThreatCommentInputSchema,
  ListThreatsInputSchema,
  ResolveThreatInputSchema,
  ThreatIdInputSchema,
} from './types';

/** Wiz has no separate threat object: a threat is an issue of type THREAT_DETECTION. */
export const threatActions: ConnectorSpec['actions'] = {
  listThreats: {
    isTool: true,
    scope: 'read',
    description:
      'List Wiz Defend threats, which are Wiz issues of type THREAT_DETECTION, filtered by severity, status, project, cloud account, resource or creation time. All filters are optional. Returns nodes[] with status, severity, affected resource and rule names, plus pageInfo and totalCount; page with first and after. Use getThreat for the actors and resources of one threat.',
    input: ListThreatsInputSchema,
    handler: async (ctx, input: ListThreatsInput) => {
      const { severity, status, projectIds, cloudAccountIds, resourceId, createdAfter } = input;
      const data = await wizRequest<{ issuesV2: unknown }>(ctx, 'listThreats', LIST_THREATS, {
        filterBy: {
          type: ['THREAT_DETECTION'],
          severity,
          status,
          project: projectIds,
          cloudAccountOrCloudOrganizationId: cloudAccountIds,
          threatResource: resourceId ? { ids: [resourceId] } : undefined,
          createdAt: createdAfter ? { after: createdAfter } : undefined,
        },
        filterScope: 'ALL_ISSUE_DETECTIONS',
        first: input.first,
        after: input.after,
      });
      return data.issuesV2;
    },
  },

  getThreat: {
    isTool: true,
    scope: 'read',
    description:
      'Get one Wiz Defend threat by id, with its description, the actors, the resources involved, the main detection with its rule and the number of detections. threatDetectionDetails is null when the id belongs to an issue that is not a threat detection.',
    input: ThreatIdInputSchema,
    handler: async (ctx, input: ThreatIdInput) =>
      wizRequest(ctx, 'getThreat', GET_THREAT, { id: input.threatId }),
  },

  resolveThreat: {
    isTool: false,
    scope: 'destroy',
    description:
      'Set a Wiz Defend threat to RESOLVED with an optional verdict and note. Changes data in Wiz. Give the verdict when it is known: Wiz may require it, and its error is returned. Resolving again without a resolutionNote removes the stored note. Returns the threat id and its new status.',
    input: ResolveThreatInputSchema,
    handler: async (ctx, input: ResolveThreatInput) => {
      const { threatId, resolutionReason, resolutionNote } = input;
      return updateIssue(ctx, 'resolveThreat', threatId, {
        status: 'RESOLVED',
        resolutionReason,
        resolutionNote,
      });
    },
  },

  setThreatInProgress: {
    isTool: false,
    scope: 'destroy',
    description:
      'Set a Wiz Defend threat to IN_PROGRESS. Changes data in Wiz. It changes only the status, not the assignee. Returns the threat id and its new status.',
    input: ThreatIdInputSchema,
    handler: async (ctx, input: ThreatIdInput) =>
      updateIssue(ctx, 'setThreatInProgress', input.threatId, { status: 'IN_PROGRESS' }),
  },

  reopenThreat: {
    isTool: false,
    scope: 'destroy',
    description:
      'Set a resolved Wiz Defend threat back to OPEN. Changes data in Wiz. Returns the threat id and its new status.',
    input: ThreatIdInputSchema,
    handler: async (ctx, input: ThreatIdInput) =>
      updateIssue(ctx, 'reopenThreat', input.threatId, { status: 'OPEN' }),
  },

  addThreatComment: {
    isTool: false,
    scope: 'write',
    description:
      'Add a comment to a Wiz Defend threat. Changes data in Wiz. Every call adds another comment, and the connector cannot delete one. Returns the comment thread id.',
    input: AddThreatCommentInputSchema,
    handler: async (ctx, input: AddThreatCommentInput) =>
      addComment(ctx, 'addThreatComment', input.threatId, input.comment),
  },
};
