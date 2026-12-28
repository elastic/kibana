/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import type { KibanaRequest, KibanaResponseFactory } from '@kbn/core-http-server';
import type { IUiSettingsClient } from '../../ui_settings_client';
import type { InternalUiSettingsRequestHandlerContext } from '../../internal_request_handler_context';
import type { InternalUiSettingsRouter } from '../../internal_request_handler_context';

export function registerInternalGetRoute(router: InternalUiSettingsRouter) {
  const getFromRequest = async (
    uiSettingsClient: IUiSettingsClient,
    context: InternalUiSettingsRequestHandlerContext,
    request: KibanaRequest<unknown, unknown, unknown, 'get'>,
    response: KibanaResponseFactory
  ) => {
    try {
      return response.ok({
        body: {
          settings: await uiSettingsClient.getUserProvided(),
        },
      });
    } catch (error) {
      if (SavedObjectsErrorHelpers.isSavedObjectsClientError(error)) {
        return response.customError({
          body: error,
          statusCode: error.output.statusCode,
        });
      }

      throw error;
    }
  };
  router.get(
    {
      path: '/internal/kibana/settings',
      validate: false,
      options: { access: 'internal' },
      security: {
        authz: {
          enabled: false,
          reason: 'This route delegates authorization to the UI Settings Client',
        },
      },
    },
    async (context, request, response) => {
      const uiSettingsClient = (await context.core).uiSettings.client;
      return await getFromRequest(uiSettingsClient, context, request, response);
    }
  );
  router.get(
    {
      path: '/internal/kibana/global_settings',
      validate: false,
      options: { access: 'internal' },
      security: {
        authz: {
          enabled: false,
          reason: 'This route delegates authorization to the UI Settings Client',
        },
      },
    },
    async (context, request, response) => {
      const uiSettingsClient = (await context.core).uiSettings.globalClient;
      return await getFromRequest(uiSettingsClient, context, request, response);
    }
  );
}
