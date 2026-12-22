/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuditEvent } from '@kbn/core-security-server';
import type { EcsEvent } from '@kbn/core/server';
import type { NonEmptyRecallSessionStores } from '../recall/include';

export enum AiIndexAuditAction {
  CREATE = 'ai_index_create',
  UPDATE = 'ai_index_update',
  CREATE_OR_UPDATE = 'ai_index_create_or_update',
  GET = 'ai_index_get',
  LIST = 'ai_index_list',
  DELETE = 'ai_index_delete',
  KI_RESTORE = 'ki_restore',
  KI_UPDATE = 'ki_update',
  KI_DELETE = 'ki_delete',
  DELETE_RESOURCES = 'ai_index_delete_resources',
  QUERY = 'ai_index_query',
  DESCRIBE = 'ai_index_describe',
  EXPORT = 'ai_index_export',
  REVIEW_ITEM_RESOLVE = 'ai_index_review_item_resolve',
}

type VerbsTuple = [string, string, string];

const eventVerbs: Record<AiIndexAuditAction, VerbsTuple> = {
  ai_index_create: ['create', 'creating', 'created'],
  ai_index_update: ['update', 'updating', 'updated'],
  ai_index_create_or_update: ['create or update', 'creating or updating', 'created or updated'],
  ai_index_get: ['access', 'accessing', 'accessed'],
  ai_index_list: ['access', 'accessing', 'accessed'],
  ai_index_delete: ['delete', 'deleting', 'deleted'],
  ki_restore: ['restore', 'restoring', 'restored'],
  ki_update: ['update', 'updating', 'updated'],
  ki_delete: ['delete', 'deleting', 'deleted'],
  ai_index_delete_resources: [
    'delete related resources of',
    'deleting related resources of',
    'deleted related resources of',
  ],
  ai_index_query: ['query', 'querying', 'queried'],
  ai_index_describe: ['describe', 'describing', 'described'],
  ai_index_export: ['export', 'exporting', 'exported'],
  ai_index_review_item_resolve: [
    'resolve a review item of',
    'resolving a review item of',
    'resolved a review item of',
  ],
};

const eventTypes: Record<AiIndexAuditAction, string> = {
  ai_index_create: 'creation',
  ai_index_update: 'change',
  ai_index_create_or_update: 'change',
  ai_index_get: 'access',
  ai_index_list: 'access',
  ai_index_delete: 'deletion',
  ki_restore: 'change',
  ki_update: 'change',
  ki_delete: 'deletion',
  ai_index_delete_resources: 'deletion',
  ai_index_query: 'access',
  ai_index_describe: 'access',
  ai_index_export: 'access',
  ai_index_review_item_resolve: 'change',
};

type AiIndexOnlyAuditAction = Exclude<
  AiIndexAuditAction,
  AiIndexAuditAction.KI_UPDATE | AiIndexAuditAction.KI_DELETE | AiIndexAuditAction.KI_RESTORE
>;

export type KiAuditAction =
  | AiIndexAuditAction.KI_UPDATE
  | AiIndexAuditAction.KI_DELETE
  | AiIndexAuditAction.KI_RESTORE;

export interface AiIndexAuditEventParams {
  action: AiIndexOnlyAuditAction;
  id?: string;
  outcome?: EcsEvent['outcome'];
  error?: Error;
}

export interface KiAuditEventParams {
  action: KiAuditAction;
  aiIndexId: string;
  kiId: string;
  outcome?: EcsEvent['outcome'];
  error?: Error;
}

export enum ImprovementAuditAction {
  RECORD = 'context_engine_improvement_record',
}

export interface ImprovementAuditEventParams {
  aiIndexId: string;
  /** How many proposals the run recorded; absent on a failed attempt. */
  recorded?: number;
  error?: Error;
}

interface AuditEventBodyParams {
  action: AiIndexAuditAction;
  doc: string;
  savedObject?: { type: string; id: string };
  outcome?: EcsEvent['outcome'];
  error?: Error;
}

const auditEventBody = ({
  action,
  doc,
  savedObject,
  outcome,
  error,
}: AuditEventBodyParams): AuditEvent => {
  const [present, progressive, past] = eventVerbs[action];
  const message = error
    ? `Failed attempt to ${present} ${doc}`
    : outcome === 'unknown'
      ? `User is ${progressive} ${doc}`
      : `User has ${past} ${doc}`;

  return {
    message,
    event: {
      action,
      category: ['database'],
      type: [eventTypes[action]],
      outcome: outcome ?? (error ? 'failure' : 'success'),
    },
    kibana: {
      saved_object: savedObject,
    },
    error: error && {
      code: error.name,
      message: error.message,
    },
  };
};

/** Audits an analysis run recording what it proposed. */
export const improvementAuditEvent = ({
  aiIndexId,
  recorded,
  error,
}: ImprovementAuditEventParams): AuditEvent => ({
  message: error
    ? `Failed attempt to record improvements for AI index [id=${aiIndexId}]`
    : `User has recorded ${recorded ?? 0} improvement(s) for AI index [id=${aiIndexId}]`,
  event: {
    action: ImprovementAuditAction.RECORD,
    category: ['database'],
    type: ['creation'],
    outcome: error ? 'failure' : 'success',
  },
  kibana: {
    saved_object: { type: 'ai_index', id: aiIndexId },
  },
  error: error && {
    code: error.name,
    message: error.message,
  },
});

export enum MemoryAuditAction {
  FORGET = 'memory_forget',
  LIST = 'memory_list',
  RECALL = 'memory_recall',
  REMEMBER = 'memory_remember',
  SAVE_EVENT = 'memory_save_event',
}

export interface MemoryRecallAuditEventParams {
  stores: NonEmptyRecallSessionStores;
  targetUserId?: string;
  error?: Error;
}

/** Audits one `_recall` request that reads short-term memory; core adds the caller, the space, and the request id. */
export const memoryRecallAuditEvent = ({
  stores,
  targetUserId,
  error,
}: MemoryRecallAuditEventParams): AuditEvent => {
  const storeList = stores.join(', ');

  return {
    message: error ? `Failed attempt to recall ${storeList}` : `User has recalled ${storeList}`,
    event: {
      action: MemoryAuditAction.RECALL,
      category: ['database'],
      type: ['access'],
      outcome: error ? 'failure' : 'success',
    },
    tags: [...stores],
    ...(targetUserId !== undefined && { user: { target: { id: targetUserId } } }),
    ...(error !== undefined && {
      error: {
        code: error.name,
        message: error.message,
      },
    }),
  };
};

export interface SessionMemoryListAuditEventParams {
  sessionId?: string;
  targetUserId?: string;
  error?: Error;
}

/** Audits one request that lists session memories; core adds the caller, the space and the request id. */
export const sessionMemoryListAuditEvent = ({
  sessionId,
  targetUserId,
  error,
}: SessionMemoryListAuditEventParams): AuditEvent => {
  const listed =
    sessionId !== undefined
      ? `the session memories of session [id=${sessionId}]`
      : 'session memories';

  return {
    message: error ? `Failed attempt to list ${listed}` : `User has listed ${listed}`,
    event: {
      action: MemoryAuditAction.LIST,
      category: ['database'],
      type: ['access'],
      outcome: error ? 'failure' : 'success',
    },
    ...(targetUserId !== undefined && { user: { target: { id: targetUserId } } }),
    ...(error !== undefined && {
      error: {
        code: error.name,
        message: error.message,
      },
    }),
  };
};

export interface SessionMemoryForgetAuditEventParams {
  memoryId: string;
  targetUserId?: string;
  failure?: 'not_found' | Error;
}

const notFoundFailure = { name: 'not_found', message: 'Session memory not found' };

/** Audits forgetting one session memory; core adds the caller, the space and the request id. */
export const sessionMemoryForgetAuditEvent = ({
  memoryId,
  targetUserId,
  failure: failureParam,
}: SessionMemoryForgetAuditEventParams): AuditEvent => {
  const doc =
    targetUserId !== undefined
      ? `session memory [id=${memoryId}] of user [id=${targetUserId}]`
      : `session memory [id=${memoryId}]`;
  const failure = failureParam === 'not_found' ? notFoundFailure : failureParam;

  return {
    message: failure ? `Failed attempt to forget ${doc}` : `User has forgotten ${doc}`,
    event: {
      action: MemoryAuditAction.FORGET,
      category: ['database'],
      type: ['deletion'],
      outcome: failure ? 'failure' : 'success',
    },
    ...(targetUserId !== undefined && { user: { target: { id: targetUserId } } }),
    kibana: {
      saved_object: { type: 'session_memory', id: memoryId },
    },
    error: failure && {
      code: failure.name,
      message: failure.message,
    },
  };
};

export interface SessionMemoryRememberAuditEventParams {
  memoryId?: string;
  sessionId: string;
  targetUserId?: string;
  revision: boolean;
  error?: Error;
}

/**
 * Audits one `_remember` request when its write finishes or the route rejects it. Core adds the
 * caller, the space, and the request id.
 */
export const sessionMemoryRememberAuditEvent = ({
  memoryId,
  sessionId,
  targetUserId,
  revision,
  error,
}: SessionMemoryRememberAuditEventParams): AuditEvent => {
  const doc = `session memory${
    memoryId !== undefined ? ` [id=${memoryId}]` : ''
  } of session [id=${sessionId}]`;

  return {
    message: error ? `Failed attempt to remember ${doc}` : `User has remembered ${doc}`,
    event: {
      action: MemoryAuditAction.REMEMBER,
      category: ['database'],
      type: [revision ? 'change' : 'creation'],
      outcome: error ? 'failure' : 'success',
    },
    ...(targetUserId !== undefined && { user: { target: { id: targetUserId } } }),
    ...(memoryId !== undefined && {
      kibana: { saved_object: { type: 'session_memory', id: memoryId } },
    }),
    error: error && {
      code: error.name,
      message: error.message,
    },
  };
};

/** Audits one `_save_event` request; core adds the caller, the space and the request id. */
export const sessionEventsSaveAuditEvent = ({
  sessionId,
  targetUserId,
  saved = 0,
  failed = 0,
  error,
}: {
  sessionId: string;
  targetUserId?: string;
  saved?: number;
  failed?: number;
  error?: Error;
}): AuditEvent => {
  const failedAll = error === undefined && saved === 0 && failed > 0;
  return {
    message: error
      ? `Failed attempt to save events of session [id=${sessionId}]`
      : failedAll
        ? `Failed to save ${failed} event(s) of session [id=${sessionId}]`
        : `User has saved ${saved} event(s) of session [id=${sessionId}], ${failed} failed`,
    event: {
      action: MemoryAuditAction.SAVE_EVENT,
      category: ['database'],
      type: ['creation'],
      outcome: error || failedAll ? 'failure' : 'success',
    },
    ...(targetUserId !== undefined && { user: { target: { id: targetUserId } } }),
    kibana: {
      saved_object: { type: 'session_events', id: sessionId },
    },
    error: error && {
      code: error.name,
      message: error.message,
    },
  };
};

export const aiIndexAuditEvent = ({
  action,
  id,
  outcome,
  error,
}: AiIndexAuditEventParams): AuditEvent => {
  const doc = id ? `AI index [id=${id}]` : 'an AI index';
  return auditEventBody({
    action,
    doc,
    savedObject: id ? { type: 'ai_index', id } : undefined,
    outcome,
    error,
  });
};

export const kiAuditEvent = ({
  action,
  aiIndexId,
  kiId,
  outcome,
  error,
}: KiAuditEventParams): AuditEvent =>
  auditEventBody({
    action,
    doc: `Knowledge Indicator [id=${kiId}] of AI index [id=${aiIndexId}]`,
    savedObject: { type: 'ki', id: kiId },
    outcome,
    error,
  });
