/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type http from 'http';
import { schema } from '@kbn/config-schema';
import type { CoreSetup, IRouter } from '@kbn/core/server';
import { CONNECTOR_TOKEN_SAVED_OBJECT_TYPE } from '@kbn/actions-plugin/server/constants/saved_objects';

import type { FixtureStartDeps } from './plugin';
import type { ProxyArgs } from './simulator';
import { Simulator } from './simulator';

export const GEMINI_TEST_TOKEN_PATH = '/internal/actions_simulators/gemini_token';
export const SEED_GEMINI_TEST_TOKEN_PRIVILEGE = 'seed_gemini_test_token';

export function initGeminiTokenRoute(router: IRouter, core: CoreSetup<FixtureStartDeps>) {
  router.post(
    {
      path: GEMINI_TEST_TOKEN_PATH,
      options: { access: 'internal' },
      security: { authz: { requiredPrivileges: [SEED_GEMINI_TEST_TOKEN_PRIVILEGE] } },
      validate: { body: schema.object({ connectorId: schema.savedObjectId() }) },
    },
    async (_context, request, response) => {
      const [{ savedObjects }, { actions }] = await core.getStartServices();
      const { connectorId } = request.body;
      const actionsClient = await actions.getActionsClientWithRequest(request);
      const connector = await actionsClient.get({ id: connectorId });
      if (connector.actionTypeId !== '.gemini') {
        return response.badRequest({ body: 'Expected a Gemini connector' });
      }

      const savedObjectsClient = savedObjects.getScopedClient(request, {
        includedHiddenTypes: [CONNECTOR_TOKEN_SAVED_OBJECT_TYPE],
      });
      const now = new Date();
      await savedObjectsClient.create(CONNECTOR_TOKEN_SAVED_OBJECT_TYPE, {
        connectorId,
        token: 'test-gemini-access-token',
        tokenType: 'access_token',
        expiresAt: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      });
      return response.noContent();
    }
  );
}

export class GeminiSimulator extends Simulator {
  private readonly returnError: boolean;

  constructor({ returnError = false, proxy }: { returnError?: boolean; proxy?: ProxyArgs }) {
    super(proxy);

    this.returnError = returnError;
  }

  public async handler(
    request: http.IncomingMessage,
    response: http.ServerResponse,
    data: Record<string, unknown>
  ) {
    if (this.returnError) {
      return GeminiSimulator.sendErrorResponse(response);
    }

    return GeminiSimulator.sendResponse(response);
  }

  private static sendResponse(response: http.ServerResponse) {
    response.statusCode = 202;
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(geminiSuccessResponse, null, 4));
  }

  private static sendErrorResponse(response: http.ServerResponse) {
    response.statusCode = 422;
    response.setHeader('Content-Type', 'application/json;charset=UTF-8');
    response.end(JSON.stringify(geminiFailedResponse, null, 4));
  }
}

export const geminiSuccessResponse = {
  candidates: [{ content: { parts: [{ text: 'Hello from Gemini' }] } }],
  usageMetadata: { promptTokenCount: 6, candidatesTokenCount: 3, totalTokenCount: 9 },
};
export const geminiFailedResponse = {
  error: {
    statusMessage: 'Bad job',
  },
};
