/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { apiUrl, buildTql, namedList, tcRequest, toAssignee, tqlString } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  AddCaseArtifactInput,
  AddCaseNoteInput,
  AddCaseTaskInput,
  CreateCaseInput,
  GetCaseInput,
  ListCasesInput,
  UpdateCaseInput,
  UpdateTaskInput,
} from './types';
import {
  AddCaseArtifactInputSchema,
  AddCaseNoteInputSchema,
  AddCaseTaskInputSchema,
  CreateCaseInputSchema,
  GetCaseInputSchema,
  ListCasesInputSchema,
  UpdateCaseInputSchema,
  UpdateTaskInputSchema,
} from './types';

/** The given fields as sent, with tags and assignee in ThreatConnect's shapes. */
const withShapes = <T extends { tags?: string[]; assignee?: Parameters<typeof toAssignee>[0] }>({
  tags,
  assignee,
  ...rest
}: T) => ({
  ...rest,
  ...(tags ? { tags: namedList(tags) } : {}),
  ...(assignee ? { assignee: toAssignee(assignee) } : {}),
});

export const caseActions: ConnectorSpec['actions'] = {
  createCase: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.createCase,
    input: CreateCaseInputSchema,
    handler: async (ctx, input: CreateCaseInput) =>
      tcRequest(ctx, 'createCase', {
        method: 'POST',
        url: apiUrl(ctx, 'cases'),
        data: withShapes(input),
      }),
  },

  updateCase: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateCase,
    input: UpdateCaseInputSchema,
    handler: async (ctx, { caseId, ...changes }: UpdateCaseInput) =>
      tcRequest(ctx, 'updateCase', {
        method: 'PUT',
        url: apiUrl(ctx, 'cases', caseId),
        data: withShapes(changes),
      }),
  },

  getCase: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getCase,
    input: GetCaseInputSchema,
    handler: async (ctx, input: GetCaseInput) =>
      tcRequest(ctx, 'getCase', {
        method: 'GET',
        url: apiUrl(ctx, 'cases', input.caseId),
        params: { fields: ['artifacts', 'tasks', 'notes'] },
      }),
  },

  listCases: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listCases,
    input: ListCasesInputSchema,
    handler: async (ctx, input: ListCasesInput) =>
      tcRequest(ctx, 'listCases', {
        method: 'GET',
        url: apiUrl(ctx, 'cases'),
        params: {
          tql: buildTql(input.tql, [
            ...(input.status ? [`status EQ ${tqlString(input.status)}`] : []),
            ...(input.severity ? [`severity EQ ${tqlString(input.severity)}`] : []),
            ...(input.tag ? [`tag EQ ${tqlString(input.tag)}`] : []),
            ...(input.assignee ? [`assigneeName EQ ${tqlString(input.assignee)}`] : []),
          ]),
          sorting: input.sorting,
          resultStart: input.resultStart,
          resultLimit: input.resultLimit,
        },
      }),
  },

  addCaseNote: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.addCaseNote,
    input: AddCaseNoteInputSchema,
    handler: async (ctx, input: AddCaseNoteInput) =>
      tcRequest(ctx, 'addCaseNote', {
        method: 'POST',
        url: apiUrl(ctx, 'notes'),
        data: { caseId: input.caseId, text: input.text },
      }),
  },

  addCaseArtifact: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.addCaseArtifact,
    input: AddCaseArtifactInputSchema,
    handler: async (ctx, { note, ...artifact }: AddCaseArtifactInput) =>
      tcRequest(ctx, 'addCaseArtifact', {
        method: 'POST',
        url: apiUrl(ctx, 'artifacts'),
        data: { ...artifact, ...(note !== undefined ? { notes: { data: [{ text: note }] } } : {}) },
      }),
  },

  addCaseTask: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.addCaseTask,
    input: AddCaseTaskInputSchema,
    handler: async (ctx, input: AddCaseTaskInput) =>
      tcRequest(ctx, 'addCaseTask', {
        method: 'POST',
        url: apiUrl(ctx, 'tasks'),
        data: withShapes(input),
      }),
  },

  updateTask: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateTask,
    input: UpdateTaskInputSchema,
    handler: async (ctx, { taskId, ...changes }: UpdateTaskInput) =>
      tcRequest(ctx, 'updateTask', {
        method: 'PUT',
        url: apiUrl(ctx, 'tasks', taskId),
        data: withShapes(changes),
      }),
  },
};
