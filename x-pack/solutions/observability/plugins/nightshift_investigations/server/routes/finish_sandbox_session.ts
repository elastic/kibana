/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { notFound } from '@hapi/boom';
import { isConversationNotFoundError } from '@kbn/agent-builder-common';
import { lazySchema, z } from '@kbn/zod/v4';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import { SandboxRpcError } from '@kbn/sandbox-plugin/server';
import {
  MAX_KEYWORD_LENGTH,
  MAX_SANDBOX_FINISH_REASON_LENGTH,
  type FinishSandboxSessionResponse,
} from '../../common';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';

const IGNORED_FINISH_RPC_STATUSES = new Set(['UNIMPLEMENTED', 'PERMISSION_DENIED']);

export const finishSandboxSessionRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/sandbox/sessions/{sessionId}/_finish',
  options: {
    access: 'internal',
    summary: 'Release a sandbox session early',
    description:
      'Advisory, idempotent teardown that releases the gVisor sandbox pod and session reservation for a conversation before its idle TTL expires.',
  },
  security: {
    authz: {
      requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.manage, 'agentBuilder:write'],
    },
  },
  params: lazySchema(() =>
    z.object({
      path: z.object({
        sessionId: z.string().min(1).max(MAX_KEYWORD_LENGTH),
      }),
      body: z
        .object({
          reason: z.string().max(MAX_SANDBOX_FINISH_REASON_LENGTH).optional(),
        })
        .nullable()
        .optional(),
    })
  ),
  handler: async ({
    request,
    params,
    logger,
    getSandboxStart,
    assertCanAccessConversation,
  }): Promise<FinishSandboxSessionResponse> => {
    // Enforce per-conversation authorization (space + converse ACL) before touching any sandbox
    // session so a caller with agentBuilder:write cannot finish another user's private sandbox.
    // AgentBuilder masks both missing and unauthorized conversations as ConversationNotFoundError
    // (a non-Boom error); map it to Boom 404 so Hapi returns 404 instead of 500.
    try {
      await assertCanAccessConversation(request, params.path.sessionId);
    } catch (error) {
      if (isConversationNotFoundError(error)) {
        throw notFound(error.message);
      }
      throw error;
    }

    const sandboxStart = getSandboxStart();
    if (!sandboxStart) {
      return { released: false };
    }
    try {
      const session = sandboxStart.getSession(request, params.path.sessionId, {
        type: 'api',
        route: 'finish_sandbox_session',
      });
      return await session.finish(params.body?.reason);
    } catch (error) {
      if (
        error instanceof SandboxRpcError &&
        IGNORED_FINISH_RPC_STATUSES.has(error.rpc.statusCode)
      ) {
        logger.debug(
          `Sandbox FinishSession ignored (${error.rpc.statusCode}) for session ${params.path.sessionId}`
        );
        return { released: false };
      }
      if (!(error instanceof SandboxRpcError)) {
        logger.debug(
          `Sandbox FinishSession skipped for session ${params.path.sessionId}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        return { released: false };
      }
      logger.warn(
        `Sandbox FinishSession failed (${error.rpc.statusCode}) for session ${params.path.sessionId}: ${error.message}`
      );
      return { released: false };
    }
  },
});
