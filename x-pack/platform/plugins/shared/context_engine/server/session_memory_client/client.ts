/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'node:crypto';
import { memoize, once } from 'lodash';
import type { CoreStart, KibanaRequest, Logger } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import {
  CONTEXT_ENGINE_ENABLED_SETTING_ID,
  CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID,
} from '@kbn/management-settings-ids';
import type { CheckPrivilegesResponse, SecurityPluginStart } from '@kbn/security-plugin/server';
import {
  RECALL_AI_INDEX_PREFIX,
  type ForgetItem,
  type ForgetResult,
  type ForgetSessionMemoryResult,
  type RememberSessionMemoryResponse,
} from '@kbn/context-engine-common';
import type { AiIndexItem } from '../../common/http_api/ai_indices';
import type { SaveSessionEventsResponse } from '../../common/http_api/session_events';
import { MAX_SESSION_MEMORY_LIST_SIZE } from '../../common/constants';
import { apiPrivileges } from '../../common/features';
import { takesMemories } from '../../common/memory';
import { deleteKi } from '../ai_indices/delete_ki';
import {
  AiIndexNotFoundError,
  AiIndexWriteForbiddenError,
  KiNotFoundError,
} from '../ai_indices/errors';
import type { AiIndexService } from '../ai_indices/service';
import {
  sessionEventsSaveAuditEvent,
  sessionMemoryForgetAuditEvent,
  sessionMemoryListAuditEvent,
  sessionMemoryRememberAuditEvent,
} from '../audit/audit_events';
import type { SessionEventInput, SessionEventsService } from '../session_events/types';
import type { BackgroundWriteTracker } from '../session_memory/background_write_tracker';
import type {
  SessionMemory,
  SessionMemoryScope,
  SessionMemoryService,
} from '../session_memory/types';
import type { ContextEngineAnalyticsService } from '../telemetry';
import { errorTypeForTelemetry } from '../telemetry';
import { resolveCallerMemoryId } from '../utils/resolve_caller_memory_id';
import { resolveSpaceId } from '../utils/resolve_space_id';
import { forgetItems, groupForgetItems } from './forget_items';
import {
  ContextEngineDisabledError,
  MANAGE_MEMORY_REQUIRED_MESSAGE,
  MemoryDisabledError,
  MemoryForbiddenError,
  NO_PROFILE_MESSAGE,
  NO_PROFILE_READ_MESSAGE,
  READ_MEMORY_REQUIRED_MESSAGE,
  RememberCapacityError,
  SessionMemoryNotFoundError,
  WRITE_REQUIRED_MESSAGE,
} from './errors';

export interface SaveSessionEventsInput {
  sessionId: string;
  /** The user the events belong to. Defaults to the caller; another user needs `contextEngine:manage_memory`. */
  userId?: string;
  /** Each must exist in the space and be writable by the caller. */
  aiIndexIds?: readonly string[];
  events: readonly SessionEventInput[];
}

export interface RememberSessionMemoryInput {
  /** Revises this memory, which must be an active memory of the target user. */
  id?: string;
  sessionId: string;
  /** The user the memory belongs to. Defaults to the caller; another user needs `contextEngine:manage_memory`. */
  userId?: string;
  /** Each must exist in the space and be writable by the caller. */
  aiIndexIds?: readonly string[];
  content: string;
  attributes?: Readonly<Record<string, string>>;
  /** When the memory happened, as an ISO 8601 date and time. */
  occurredAt?: string;
}

export interface HasSessionMemoriesInput {
  aiIndexId: string;
}

export interface ListSessionMemoriesInput {
  /** The user the memories belong to. Defaults to the caller; another user needs `contextEngine:manage_memory`. */
  userId?: string;
  /** Only memories of this session. */
  sessionId?: string;
}

/** The fields of an AI index that decide whether a caller can write memories to it. */
export type MemoryWriteCandidate = Pick<AiIndexItem, 'id' | 'dreaming' | 'dest'>;

export interface ForgetInput {
  /** Applies only to session memories. KIs are always deleted as the caller. */
  userId?: string;
  items: readonly ForgetItem[];
}

/**
 * Reads and writes session events and memories on behalf of one request. Every method but
 * `getMemoryWritableAiIndexIds` checks that Context Engine (and, except for `forget`, memory) is
 * on. Every write method also checks that the caller may write for the target user and to each AI
 * index, and audits the outcome.
 */
export interface SessionMemoryClient {
  /** Saves the events of a session and returns one result per event, in input order. */
  saveEvents(input: SaveSessionEventsInput): Promise<SaveSessionEventsResponse>;
  /**
   * Checks the request, then writes the memory in the background and returns its id at once. A
   * failed background write is logged and audited, not thrown.
   */
  remember(input: RememberSessionMemoryInput): Promise<RememberSessionMemoryResponse>;
  /** Forgets session memories and KIs once per source and id, in input order. Works while memory is off. */
  forget(input: ForgetInput): Promise<ForgetResult[]>;
  /**
   * Whether the caller saved a memory for the AI index in this space that retention has not
   * removed yet, forgotten ones included. Reads only the caller's own memories, so it needs only
   * `read` and audits nothing.
   */
  hasMemories(input: HasSessionMemoriesInput): Promise<boolean>;
  /**
   * Lists the target user's live memories in this space, most recently revised first, up to
   * `MAX_SESSION_MEMORY_LIST_SIZE`. Needs `read`, and `manage_memory` to read another user's.
   * Writes one `memory_list` audit event.
   */
  listMemories(input?: ListSessionMemoriesInput): Promise<SessionMemory[]>;
  /**
   * The ids of the AI indices the caller can write memories to: the AI index takes memories, and
   * the caller has the Context Engine write privilege and can write its backing index, as `saveEvents`
   * and `remember` check. One privilege check covers them all. Checks no setting and audits nothing.
   */
  getMemoryWritableAiIndexIds(
    aiIndices: readonly MemoryWriteCandidate[]
  ): Promise<ReadonlySet<string>>;
}

export interface SessionMemoryClientDeps {
  core: Pick<
    CoreStart,
    'uiSettings' | 'savedObjects' | 'userProfile' | 'security' | 'elasticsearch'
  >;
  authz: Pick<SecurityPluginStart['authz'], 'checkPrivilegesDynamicallyWithRequest' | 'actions'>;
  aiIndexService: Pick<AiIndexService, 'get'>;
  sessionEvents: Pick<SessionEventsService, 'saveEvents'>;
  sessionMemory: Pick<SessionMemoryService, 'get' | 'remember' | 'forget' | 'hasAny' | 'list'>;
  backgroundWrites: BackgroundWriteTracker;
  analyticsService: Pick<
    ContextEngineAnalyticsService,
    'reportRemember' | 'reportSaveEvent' | 'reportForget' | 'reportListMemories' | 'reportKiWrite'
  >;
  logger: Logger;
}

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];

type Privileges = CheckPrivilegesResponse['privileges'];

/** Asks for the `write` privilege on each backing index. */
const backingIndexWritePrivileges = (dests: readonly string[]) => ({
  cluster: [],
  index: Object.fromEntries(unique(dests).map((dest) => [dest, ['write']])),
});

const isKibanaPrivilegeAuthorized = ({ kibana }: Privileges, action: string): boolean =>
  kibana.some(({ privilege, authorized }) => privilege === action && authorized);

const canWriteBackingIndex = ({ elasticsearch }: Privileges, dest: string): boolean =>
  elasticsearch.index[dest]?.some(
    ({ privilege, authorized }) => privilege === 'write' && authorized
  ) ?? false;

const toError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

/** An Elasticsearch exception type, such as `strict_dynamic_mapping_exception`. */
const ES_ERROR_TYPE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

interface ErrorBody {
  error?: { type?: string };
}

const responseErrorType = (error: { body?: ErrorBody }): string | undefined => {
  const type = error.body?.error?.type;
  return typeof type === 'string' && ES_ERROR_TYPE_PATTERN.test(type) ? type : undefined;
};

/** Keeps Elasticsearch reasons and bodies out of logs and audit events of background writes, but keeps the status and exception type. */
const toSafeWriteError = (error: unknown): Error => {
  const name = error instanceof Error && error.name ? error.name : 'Error';
  let message = name;
  if (isResponseError(error) && error.statusCode !== undefined) {
    const type = responseErrorType(error);
    message = `${name} (status ${error.statusCode}${type ? `, ${type}` : ''})`;
  }
  return Object.assign(new Error(message), { name });
};

/** A refusal is the caller's to read in full; anything else is cut down like a failed write. */
const toSafeReadError = (error: unknown): Error =>
  error instanceof MemoryForbiddenError ? error : toSafeWriteError(error);

const auditFailureForResult = (
  result: ForgetSessionMemoryResult
): 'not_found' | Error | undefined => {
  switch (result.outcome) {
    case 'forgotten':
    case 'already_forgotten':
      return undefined;
    case 'not_found':
      return 'not_found';
    case 'failed':
      return Object.assign(new Error(result.error), { name: 'failed' });
    default: {
      const exhaustive: never = result;
      throw new Error(`Unsupported forget result: ${JSON.stringify(exhaustive)}`);
    }
  }
};

/** Creates the session memory client for one request. */
export const createSessionMemoryClient = (
  {
    core,
    authz,
    aiIndexService,
    sessionEvents,
    sessionMemory,
    backgroundWrites,
    analyticsService,
    logger,
  }: SessionMemoryClientDeps,
  request: KibanaRequest
): SessionMemoryClient => {
  const space = resolveSpaceId(request);
  const auditLogger = core.security.audit.asScoped(request);
  const readAction = authz.actions.api.get(apiPrivileges.readContextEngine);
  const writeAction = authz.actions.api.get(apiPrivileges.writeContextEngine);
  const manageMemoryAction = authz.actions.api.get(apiPrivileges.manageMemory);
  // Checks the request's space, or globally without Spaces, like route authorization does.
  const checkPrivileges = authz.checkPrivilegesDynamicallyWithRequest(request);
  const getScopedClient = once(() => core.savedObjects.getScopedClient(request));

  const isMemoryEnabled = async (): Promise<boolean> => {
    const settings = core.uiSettings.globalAsScopedToClient(getScopedClient());
    return (await settings.get<boolean>(CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID)) ?? false;
  };

  const assertEnabled = async ({ memory }: { memory: boolean }): Promise<void> => {
    const contextEngineEnabled = await core.uiSettings
      .asScopedToClient(getScopedClient())
      .get<boolean>(CONTEXT_ENGINE_ENABLED_SETTING_ID);
    if (!contextEngineEnabled) {
      throw new ContextEngineDisabledError();
    }
    if (memory && !(await isMemoryEnabled())) {
      throw new MemoryDisabledError();
    }
  };

  const checkWritePrivileges = async (): Promise<Privileges> => {
    const { privileges } = await checkPrivileges({ kibana: [writeAction, manageMemoryAction] });
    if (!isKibanaPrivilegeAuthorized(privileges, writeAction)) {
      throw new MemoryForbiddenError(WRITE_REQUIRED_MESSAGE);
    }
    return privileges;
  };

  /** Returns the user to write for: `requestedUserId`, else the caller. */
  const resolveTargetUser = async (requestedUserId: string | undefined): Promise<string> => {
    const privileges = await checkWritePrivileges();
    if (
      requestedUserId !== undefined &&
      isKibanaPrivilegeAuthorized(privileges, manageMemoryAction)
    ) {
      return requestedUserId;
    }
    const callerUserId = await resolveCallerMemoryId({
      principal: core.security.authc.getPrincipal(request),
      getCurrentProfileId: () => core.userProfile.getCurrentProfileId({ request }),
    });
    const userId = requestedUserId ?? callerUserId;
    if (userId === undefined) {
      throw new MemoryForbiddenError(NO_PROFILE_MESSAGE);
    }
    if (userId !== callerUserId) {
      throw new MemoryForbiddenError(MANAGE_MEMORY_REQUIRED_MESSAGE);
    }
    return userId;
  };

  /** Returns the user to read for: `requestedUserId`, else the caller. The same rules as recall. */
  const resolveReadUser = async (requestedUserId: string | undefined): Promise<string> => {
    const { privileges } = await checkPrivileges({ kibana: [readAction, manageMemoryAction] });
    const hasPrivilege = (action: string) =>
      privileges.kibana.some(({ privilege, authorized }) => privilege === action && authorized);
    if (!hasPrivilege(readAction)) {
      throw new MemoryForbiddenError(READ_MEMORY_REQUIRED_MESSAGE);
    }
    if (requestedUserId !== undefined && hasPrivilege(manageMemoryAction)) {
      return requestedUserId;
    }
    const callerUserId = await resolveCallerMemoryId({
      principal: core.security.authc.getPrincipal(request),
      getCurrentProfileId: () => core.userProfile.getCurrentProfileId({ request }),
    });
    const userId = requestedUserId ?? callerUserId;
    if (userId === undefined) {
      throw new MemoryForbiddenError(NO_PROFILE_READ_MESSAGE);
    }
    if (userId !== callerUserId) {
      throw new MemoryForbiddenError(MANAGE_MEMORY_REQUIRED_MESSAGE);
    }
    return userId;
  };

  /**
   * Throws `AiIndexNotFoundError` for an AI index missing from the space, and
   * `AiIndexWriteForbiddenError` when the caller cannot write an AI index's backing index. Run it
   * only for an authorized caller: looking up a managed AI index can create it.
   */
  const assertAiIndicesWritable = async (aiIndexIds: readonly string[]): Promise<void> => {
    if (aiIndexIds.length === 0) {
      return;
    }
    const aiIndices = await Promise.all(aiIndexIds.map((id) => aiIndexService.get(id, space)));
    const { privileges } = await checkPrivileges({
      elasticsearch: backingIndexWritePrivileges(aiIndices.map(({ dest }) => dest.value)),
    });
    const notWritable = aiIndices.find(({ dest }) => !canWriteBackingIndex(privileges, dest.value));
    if (notWritable) {
      throw new AiIndexWriteForbiddenError(notWritable.id);
    }
  };

  return {
    async saveEvents({ sessionId, userId: requestedUserId, aiIndexIds = [], events }) {
      const startedAt = Date.now();
      await assertEnabled({ memory: true });
      const uniqueAiIndexIds = unique(aiIndexIds);
      let targetUserId = requestedUserId;
      const audit = (outcome: { saved?: number; failed?: number; error?: Error }) =>
        auditLogger.log(sessionEventsSaveAuditEvent({ sessionId, targetUserId, ...outcome }));

      let response: SaveSessionEventsResponse;
      try {
        targetUserId = await resolveTargetUser(requestedUserId);
        await assertAiIndicesWritable(uniqueAiIndexIds);
        response = await sessionEvents.saveEvents(
          { space, userId: targetUserId },
          { sessionId, aiIndexIds: uniqueAiIndexIds, events }
        );
      } catch (error) {
        audit({ error: toError(error) });
        analyticsService.reportSaveEvent({
          outcome: 'failure',
          totalMs: Date.now() - startedAt,
          errorType: errorTypeForTelemetry(error),
        });
        throw error;
      }

      const failed = response.results.filter(({ status }) => status === 'failed').length;
      const saved = response.results.length - failed;
      audit({ saved, failed });
      analyticsService.reportSaveEvent({
        outcome: 'success',
        totalMs: Date.now() - startedAt,
        eventsSaved: saved,
        eventsFailed: failed,
      });
      return response;
    },

    async remember({
      id,
      sessionId,
      userId: requestedUserId,
      aiIndexIds = [],
      content,
      attributes,
      occurredAt,
    }) {
      const startedAt = Date.now();
      await assertEnabled({ memory: true });
      const uniqueAiIndexIds = unique(aiIndexIds);
      let targetUserId = requestedUserId;
      const audit = (outcome: { memoryId?: string; error?: Error }) =>
        auditLogger.log(
          sessionMemoryRememberAuditEvent({
            sessionId,
            targetUserId,
            revision: id !== undefined,
            ...outcome,
          })
        );
      const operation = id !== undefined ? 'revise' : 'create';
      const reportFailure = (error: unknown) =>
        analyticsService.reportRemember({
          outcome: 'failure',
          totalMs: Date.now() - startedAt,
          operation,
          errorType: errorTypeForTelemetry(error),
        });

      let scope: SessionMemoryScope;
      let revised: SessionMemory | undefined;
      try {
        targetUserId = await resolveTargetUser(requestedUserId);
        await assertAiIndicesWritable(uniqueAiIndexIds);
        scope = { space, userId: targetUserId };
        if (id !== undefined) {
          revised = await sessionMemory.get(scope, id);
          if (!revised) {
            throw new SessionMemoryNotFoundError(id);
          }
        }
      } catch (error) {
        audit({ memoryId: id, error: toError(error) });
        reportFailure(error);
        throw error;
      }

      const memoryId = id ?? randomUUID();
      const writeInBackground = async () => {
        try {
          await sessionMemory.remember(scope, {
            id: memoryId,
            sessionId,
            content,
            aiIndexIds: uniqueAiIndexIds,
            attributes,
            occurredAt: occurredAt ?? revised?.occurredAt,
          });
          audit({ memoryId });
          analyticsService.reportRemember({
            outcome: 'success',
            totalMs: Date.now() - startedAt,
            operation,
          });
        } catch (error) {
          const safeError = toSafeWriteError(error);
          logger.error(`Failed to remember session memory [id=${memoryId}]: ${safeError.message}`);
          audit({ memoryId, error: safeError });
          reportFailure(error);
        }
      };
      if (!backgroundWrites.tryStart(writeInBackground)) {
        const error = new RememberCapacityError();
        audit({ memoryId: id, error });
        reportFailure(error);
        throw error;
      }
      return { id: memoryId };
    },

    async forget({ userId: requestedUserId, items }) {
      const startedAt = Date.now();
      await assertEnabled({ memory: false });
      const batch = groupForgetItems(items);
      const memoryIds = batch.memories.map(([, { id }]) => id);
      let targetUserId = requestedUserId;
      const audit = (memoryId: string, failure?: 'not_found' | Error) =>
        auditLogger.log(sessionMemoryForgetAuditEvent({ memoryId, targetUserId, failure }));

      const getAiIndex = memoize(async (id: string) => {
        const aiIndex = await aiIndexService.get(id, space);
        const { dest } = aiIndex;
        // An already-deleted KI skips the write. Check the same update or append permission on retries.
        const required = dest.type === 'data_stream' ? 'create_doc' : 'index';
        const { privileges } = await checkPrivileges({
          elasticsearch: { cluster: [], index: { [dest.value]: [required] } },
        });
        const canDelete = privileges.elasticsearch.index[dest.value]?.some(
          ({ privilege, authorized }) => privilege === required && authorized
        );
        if (!canDelete) {
          throw new AiIndexWriteForbiddenError(id);
        }
        return aiIndex;
      });
      const memoryEnabled = once(isMemoryEnabled);
      const getEsClient = once(() => core.elasticsearch.client.asScoped(request).asCurrentUser);
      const forgetKi = async ({ source, id }: ForgetItem): Promise<ForgetSessionMemoryResult> => {
        try {
          const { alreadyDeleted } = await deleteKi({
            aiIndexId: source.slice(RECALL_AI_INDEX_PREFIX.length),
            kiId: id,
            spaceId: space,
            esClient: getEsClient(),
            getAiIndex,
            isMemoryEnabled: memoryEnabled,
            auditLogger,
            analyticsService,
            logger,
          });
          return { id, outcome: alreadyDeleted ? 'already_forgotten' : 'forgotten' };
        } catch (error) {
          if (
            error instanceof AiIndexNotFoundError ||
            error instanceof AiIndexWriteForbiddenError ||
            error instanceof KiNotFoundError ||
            (isResponseError(error) && (error.statusCode === 403 || error.statusCode === 404))
          ) {
            return { id, outcome: 'not_found' };
          }
          const { message } = toSafeWriteError(error);
          logger.error(`Failed to forget KI [source=${source}, id=${id}]: ${message}`);
          return { id, outcome: 'failed', error: message };
        }
      };

      let results: ForgetResult[];
      try {
        let memoryResults: ForgetSessionMemoryResult[] = [];
        if (memoryIds.length === 0) {
          await checkWritePrivileges();
        } else {
          targetUserId = await resolveTargetUser(requestedUserId);
          const write = sessionMemory.forget({ space, userId: targetUserId }, memoryIds);
          memoryResults = await write.catch((error) => {
            if (batch.indices.length === 0) {
              throw error;
            }
            const { message } = toSafeWriteError(error);
            logger.error(
              `Failed to forget session memories [count=${memoryIds.length}]: ${message}`
            );
            return memoryIds.map((id) => ({ id, outcome: 'failed' as const, error: message }));
          });
        }
        results = await forgetItems(batch, memoryResults, forgetKi);
      } catch (error) {
        const failure = toError(error);
        memoryIds.forEach((id) => audit(id, failure));
        analyticsService.reportForget({
          outcome: 'failure',
          totalMs: Date.now() - startedAt,
          errorType: errorTypeForTelemetry(error),
        });
        throw error;
      }

      for (const result of results) {
        if (result.source === 'session_memory') {
          audit(result.id, auditFailureForResult(result));
        }
      }
      const countOf = (outcome: ForgetSessionMemoryResult['outcome']) =>
        results.filter((result) => result.outcome === outcome).length;
      analyticsService.reportForget({
        outcome: 'success',
        totalMs: Date.now() - startedAt,
        memoriesForgotten: countOf('forgotten'),
        memoriesAlreadyForgotten: countOf('already_forgotten'),
        memoriesNotFound: countOf('not_found'),
        memoriesFailed: countOf('failed'),
      });
      return results;
    },

    async hasMemories({ aiIndexId }) {
      await assertEnabled({ memory: true });
      const { privileges } = await checkPrivileges({ kibana: [readAction] });
      const canRead = privileges.kibana.some(
        ({ privilege, authorized }) => privilege === readAction && authorized
      );
      if (!canRead) {
        throw new MemoryForbiddenError(READ_MEMORY_REQUIRED_MESSAGE);
      }
      const userId = await resolveCallerMemoryId({
        principal: core.security.authc.getPrincipal(request),
        getCurrentProfileId: () => core.userProfile.getCurrentProfileId({ request }),
      });
      if (userId === undefined) {
        throw new MemoryForbiddenError(NO_PROFILE_READ_MESSAGE);
      }
      return sessionMemory.hasAny({ space, userId }, aiIndexId);
    },

    async listMemories({ userId: requestedUserId, sessionId } = {}) {
      const startedAt = Date.now();
      await assertEnabled({ memory: true });
      let targetUserId = requestedUserId;
      const sessionScoped = sessionId !== undefined;
      try {
        targetUserId = await resolveReadUser(requestedUserId);
        const memories = await sessionMemory.list(
          { space, userId: targetUserId },
          { size: MAX_SESSION_MEMORY_LIST_SIZE, ...(sessionId !== undefined && { sessionId }) }
        );
        auditLogger.log(sessionMemoryListAuditEvent({ sessionId, targetUserId }));
        analyticsService.reportListMemories({
          outcome: 'success',
          totalMs: Date.now() - startedAt,
          sessionScoped,
          memoriesReturned: memories.length,
          limitReached: memories.length >= MAX_SESSION_MEMORY_LIST_SIZE,
        });
        return memories;
      } catch (error) {
        auditLogger.log(
          sessionMemoryListAuditEvent({ sessionId, targetUserId, error: toSafeReadError(error) })
        );
        analyticsService.reportListMemories({
          outcome: 'failure',
          totalMs: Date.now() - startedAt,
          sessionScoped,
          errorType: errorTypeForTelemetry(error),
        });
        throw error;
      }
    },

    async getMemoryWritableAiIndexIds(aiIndices) {
      const candidates = aiIndices.filter((aiIndex) => takesMemories(aiIndex));
      if (candidates.length === 0) {
        return new Set();
      }
      const { privileges } = await checkPrivileges({
        kibana: [writeAction],
        elasticsearch: backingIndexWritePrivileges(candidates.map(({ dest }) => dest.value)),
      });
      if (!isKibanaPrivilegeAuthorized(privileges, writeAction)) {
        return new Set();
      }
      return new Set(
        candidates
          .filter(({ dest }) => canWriteBackingIndex(privileges, dest.value))
          .map(({ id }) => id)
      );
    },
  };
};
