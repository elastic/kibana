/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import { SEMANTIC_CATALOG_URL } from '../../../common/semantic_catalog';
import type { FieldsMetadataBackendLibs } from '../../lib/shared_types';

export const initFindSemanticDefinitionsRoute = ({
  router,
  getStartServices,
}: FieldsMetadataBackendLibs) => {
  router.versioned
    .post({
      access: 'internal',
      path: SEMANTIC_CATALOG_URL,
      security: {
        authz: {
          enabled: false,
          reason:
            'This endpoint exposes only globally configured static semantic registries, which administrators must treat as readable by all Kibana users.',
        },
      },
    })
    .addVersion(
      {
        version: '1',
        validate: {
          request: {
            body: schema.object({
              fieldNames: schema.arrayOf(schema.string({ minLength: 1, maxLength: 1024 }), {
                minSize: 1,
                maxSize: 100,
              }),
            }),
          },
        },
      },
      async (_context, request, response) => {
        const [, , start] = await getStartServices();
        return response.ok({ body: start.findSemanticDefinitions(request.body.fieldNames) });
      }
    );
};
