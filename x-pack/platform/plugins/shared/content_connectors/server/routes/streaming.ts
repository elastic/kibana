/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import { i18n } from '@kbn/i18n';
import {
  fetchConnectorById,
  fetchStreamingSyncJob,
  getDeadLetterSettings,
  getDeadLetterTemplateName,
  installDeadLetterTemplate,
} from '@kbn/search-connectors';

import { ErrorCode } from '../../common/types/error_codes';
import type { SearchConnectorsPluginSetupDependencies } from '../types';
import { createError } from '../utils/create_error';
import { elasticsearchErrorHandler } from '../utils/elasticsearch_error_handler';
import { isUnauthorizedException } from '../utils/identify_exceptions';
import { idSchema } from './schemas';

export function registerStreamingRoutes({
  cloud,
  log,
  router,
}: Pick<SearchConnectorsPluginSetupDependencies, 'cloud' | 'log' | 'router'>) {
  router.get(
    {
      path: '/internal/content_connectors/connectors/{connectorId}/streaming_sync_job',
      validate: {
        params: schema.object({
          connectorId: idSchema,
        }),
      },
      security: {
        authz: {
          enabled: false,
          reason: 'This route delegates authorization to the scoped ES client',
        },
      },
    },
    elasticsearchErrorHandler(log, async (context, request, response) => {
      const { client } = (await context.core).elasticsearch;
      const syncJob = await fetchStreamingSyncJob(client.asCurrentUser, request.params.connectorId);
      return response.ok({ body: { syncJob: syncJob ?? null } });
    })
  );

  router.post(
    {
      path: '/internal/content_connectors/connectors/{connectorId}/dead_letter_template',
      validate: {
        params: schema.object({
          connectorId: idSchema,
        }),
      },
      security: {
        authz: {
          enabled: false,
          reason: 'This route delegates authorization to the scoped ES client',
        },
      },
    },
    elasticsearchErrorHandler(log, async (context, request, response) => {
      const { client } = (await context.core).elasticsearch;
      const { connectorId } = request.params;
      const connector = await fetchConnectorById(client.asCurrentUser, connectorId);

      if (!connector) {
        return createError({
          errorCode: ErrorCode.RESOURCE_NOT_FOUND,
          message: `Content crawler with id ${connectorId} is not found.`,
          response,
          statusCode: 404,
        });
      }

      const settings = getDeadLetterSettings(connector);
      if (!settings) {
        return response.ok({ body: { installed: false } });
      }

      try {
        const result = await installDeadLetterTemplate(client.asCurrentUser, settings, {
          includeSettings: !cloud?.isServerlessEnabled,
        });
        return response.ok({ body: result });
      } catch (error) {
        if (isUnauthorizedException(error)) {
          return createError({
            errorCode: ErrorCode.UNAUTHORIZED,
            message: i18n.translate(
              'xpack.contentConnectors.routes.streaming.deadLetterTemplateUnauthorizedError',
              {
                defaultMessage:
                  'The configuration was saved, but the index template {templateName} of the dead letter data stream {dataStream} could not be installed. You need the manage_index_templates cluster privilege. Rejected documents are not stored until someone with that privilege saves the configuration again.',
                values: {
                  dataStream: settings.dataStream,
                  templateName: getDeadLetterTemplateName(settings.dataStream),
                },
              }
            ),
            response,
            statusCode: 403,
          });
        }
        if (error?.meta?.statusCode === 400) {
          return createError({
            errorCode: ErrorCode.PARAMETER_CONFLICT,
            message: i18n.translate(
              'xpack.contentConnectors.routes.streaming.deadLetterTemplateInvalidError',
              {
                defaultMessage:
                  'The configuration was saved, but Elasticsearch refused the index template of the dead letter data stream {dataStream}: {reason}',
                values: {
                  dataStream: settings.dataStream,
                  reason: error.meta.body?.error?.reason ?? error.message,
                },
              }
            ),
            response,
            statusCode: 400,
          });
        }
        throw error;
      }
    })
  );
}
