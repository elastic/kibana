/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Configuration push and job actions, folders and the directory user lookup. */

import type { ConnectorSpec } from '../../connector_spec';
import { idSegment, scmRequest, unique } from './client';
import { CIE_USERS_PATH, OPERATIONS_PATH, SETUP_PATH } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  GetConfigJobInput,
  GetUserInput,
  ListFoldersInput,
  PageInput,
  PushCandidateConfigInput,
  RollbackRunningConfigInput,
} from './policy_types';
import {
  GetConfigJobInputSchema,
  GetUserInputSchema,
  ListConfigVersionsInputSchema,
  ListFoldersInputSchema,
  PushCandidateConfigInputSchema,
  RollbackRunningConfigInputSchema,
} from './policy_types';

const CONFIG_VERSIONS_PATH = `${OPERATIONS_PATH}/config-versions`;

export const operationsActions: ConnectorSpec['actions'] = {
  listFolders: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listFolders,
    input: ListFoldersInputSchema,
    handler: (ctx, input: ListFoldersInput) =>
      scmRequest(ctx, {
        action: 'listFolders',
        method: 'GET',
        path: `${SETUP_PATH}/folders`,
        params: { name: input.name, limit: input.limit, offset: input.offset },
      }),
  },
  pushCandidateConfig: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.pushCandidateConfig,
    input: PushCandidateConfigInputSchema,
    handler: (ctx, input: PushCandidateConfigInput) =>
      scmRequest(ctx, {
        action: 'pushCandidateConfig',
        method: 'POST',
        path: `${CONFIG_VERSIONS_PATH}/candidate:push`,
        data: {
          folders: unique(input.folders),
          admin: input.admin,
          description: input.description,
        },
      }),
  },
  getConfigJob: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getConfigJob,
    input: GetConfigJobInputSchema,
    handler: (ctx, input: GetConfigJobInput) =>
      scmRequest(ctx, {
        action: 'getConfigJob',
        method: 'GET',
        path: `${OPERATIONS_PATH}/jobs/${idSegment(input.jobId)}`,
      }),
  },
  listConfigVersions: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listConfigVersions,
    input: ListConfigVersionsInputSchema,
    handler: (ctx, input: PageInput) =>
      scmRequest(ctx, {
        action: 'listConfigVersions',
        method: 'GET',
        path: CONFIG_VERSIONS_PATH,
        params: { limit: input.limit, offset: input.offset },
      }),
  },
  rollbackRunningConfig: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.rollbackRunningConfig,
    input: RollbackRunningConfigInputSchema,
    handler: (ctx, input: RollbackRunningConfigInput) =>
      scmRequest(ctx, {
        action: 'rollbackRunningConfig',
        method: 'POST',
        path: `${CONFIG_VERSIONS_PATH}:push`,
        data: {
          version: input.version,
          containers: unique(input.containers),
          devices: unique(input.devices),
        },
      }),
  },
  getUser: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getUser,
    input: GetUserInputSchema,
    handler: (ctx, input: GetUserInput) =>
      scmRequest(ctx, {
        action: 'getUser',
        method: 'POST',
        path: CIE_USERS_PATH,
        data: {
          domain: input.domain,
          name: { attrName: input.attrName, attrValue: input.attrValue, match: input.match },
          attrs: input.attrs,
          pageNum: input.pageNum,
          pageSz: input.pageSz,
        },
      }),
  },
};
