/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BulkRequest, MappingTypeMapping } from '@elastic/elasticsearch/lib/api/types';
import { schema } from '@kbn/config-schema';
import type { IRouter, Logger } from '@kbn/core/server';
import { AuthzDisabled } from '@kbn/core-security-server';
import { GUIDED_API_INGEST_PATH } from '../../common/constants';
import { GUIDED_API_EXAMPLES, type GuidedApiExampleId } from '../../common/guided_api_examples';

const exampleIdSchema = schema.oneOf([schema.literal('generate'), schema.literal('store')]);

const INGEST_TIMEOUT = '2m';

const statusCodeOf = (error: unknown): number => {
  if (typeof error === 'object' && error != null && 'statusCode' in error) {
    const { statusCode } = error as { statusCode?: unknown };
    if (typeof statusCode === 'number') {
      return statusCode;
    }
  }
  return 500;
};

const messageOf = (error: unknown): string =>
  error instanceof Error && error.message.length > 0 ? error.message : 'Failed to load the example';

/** The first bulk item failure, when Elasticsearch accepted the request but rejected a document. */
const bulkFailureReason = (
  items: ReadonlyArray<Record<string, { error?: { reason?: string } }>>
) => {
  for (const item of items) {
    for (const action of Object.values(item)) {
      if (action?.error?.reason) {
        return action.error.reason;
      }
    }
  }
  return undefined;
};

/** Replaces the example index and loads its documents as the current user. */
export const registerGuidedApiIngestRoute = (router: IRouter, logger: Logger) => {
  router.post(
    {
      path: GUIDED_API_INGEST_PATH,
      validate: {
        body: schema.object({
          example: exampleIdSchema,
        }),
      },
      security: {
        authz: AuthzDisabled.fromReason(
          "Creates one fixed example index as the current user. Elasticsearch enforces the caller's index privileges."
        ),
      },
    },
    async (context, request, response) => {
      const exampleId = request.body.example as GuidedApiExampleId;
      const example = GUIDED_API_EXAMPLES[exampleId];

      try {
        const client = (await context.core).elasticsearch.client.asCurrentUser;
        const requestOptions = { requestTimeout: 120000 };
        await client.indices.delete(
          { index: example.indexName, ignore_unavailable: true },
          requestOptions
        );
        await client.indices.create(
          {
            index: example.indexName,
            mappings: example.mappings as MappingTypeMapping,
            timeout: INGEST_TIMEOUT,
          },
          requestOptions
        );
        const operations = example.documents.flatMap((document) => [
          { index: { _index: example.indexName } },
          document,
        ]) as BulkRequest['operations'];
        const result = await client.bulk({ operations, timeout: INGEST_TIMEOUT }, requestOptions);

        if (result.errors) {
          const reason = bulkFailureReason(
            (result.items ?? []) as Array<Record<string, { error?: { reason?: string } }>>
          );
          logger.warn(
            `Guided API example bulk reported item errors for ${example.indexName}: ${
              reason ?? 'unknown'
            }`
          );
          return response.customError({
            statusCode: 400,
            body: {
              message: reason ?? 'Failed to index the example documents',
            },
          });
        }

        return response.ok({ body: { indexName: example.indexName } });
      } catch (error) {
        const message = messageOf(error);
        logger.warn(`Failed to load the guided API example ${exampleId}: ${message}`);
        return response.customError({
          statusCode: statusCodeOf(error),
          body: { message },
        });
      }
    }
  );
};
