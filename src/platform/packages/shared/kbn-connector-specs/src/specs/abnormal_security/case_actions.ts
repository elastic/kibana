/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { apiUrl, getJson } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  CaseActionStatusInput,
  CaseIdInput,
  ListCasesInput,
  UpdateCaseStatusInput,
} from './types';
import {
  CaseActionStatusInputSchema,
  CaseIdInputSchema,
  ListCasesInputSchema,
  UpdateCaseStatusInputSchema,
} from './types';

export const caseActions: ConnectorSpec['actions'] = {
  listCases: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listCases,
    input: ListCasesInputSchema,
    handler: async (ctx, input: ListCasesInput) => getJson(ctx, ['cases'], input),
  },

  getCase: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getCase,
    input: CaseIdInputSchema,
    handler: async (ctx, input: CaseIdInput) => getJson(ctx, ['cases', input.caseId]),
  },

  updateCaseStatus: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateCaseStatus,
    input: UpdateCaseStatusInputSchema,
    handler: async (ctx, input: UpdateCaseStatusInput) => {
      const { data } = await ctx.client.post(apiUrl(ctx, 'cases', input.caseId), {
        action: input.action,
        ...(input.resolutionStatus !== undefined
          ? { resolution_status: input.resolutionStatus }
          : {}),
        ...(input.comment !== undefined ? { comment: input.comment } : {}),
      });
      return data;
    },
  },

  getCaseActionStatus: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getCaseActionStatus,
    input: CaseActionStatusInputSchema,
    handler: async (ctx, input: CaseActionStatusInput) =>
      getJson(ctx, ['cases', input.caseId, 'actions', input.actionId]),
  },

  getCaseAnalysis: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getCaseAnalysis,
    input: CaseIdInputSchema,
    handler: async (ctx, input: CaseIdInput) => getJson(ctx, ['cases', input.caseId, 'analysis']),
  },
};
