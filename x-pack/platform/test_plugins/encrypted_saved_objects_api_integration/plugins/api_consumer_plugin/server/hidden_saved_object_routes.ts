/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, IRouter, SavedObject } from '@kbn/core/server';
import { z } from '@kbn/zod/v4';
import { BooleanFromString } from '@kbn/zod-helpers/v4';

import type { PluginsSetup, PluginsStart } from '.';

export function registerHiddenSORoutes(
  router: IRouter,
  core: CoreSetup<PluginsStart>,
  deps: PluginsSetup,
  hiddenTypes: string[]
) {
  router.get(
    {
      path: '/api/hidden_saved_objects/get-decrypted-as-internal-user/{type}/{id}',
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: { params: (value) => ({ value }) },
    },
    async (context, request, response) => {
      const [, { encryptedSavedObjects }] = await core.getStartServices();
      const spaceId = request.spaceId;
      const namespace = deps.spaces.spacesService.spaceIdToNamespace(spaceId);
      try {
        return response.ok({
          body: await encryptedSavedObjects
            .getClient({
              includedHiddenTypes: [request.params.type],
            })
            .getDecryptedAsInternalUser(request.params.type, request.params.id, { namespace }),
        });
      } catch (err) {
        if (encryptedSavedObjects.isEncryptionError(err)) {
          return response.badRequest({ body: 'Failed to decrypt attributes' });
        }

        return response.customError({ body: err, statusCode: 500 });
      }
    }
  );

  router.get(
    {
      path: '/api/hidden_saved_objects/create-point-in-time-finder-decrypted-as-internal-user',
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: { query: z.strictObject({ type: z.string() }) },
    },
    async (context, request, response) => {
      const [, { encryptedSavedObjects }] = await core.getStartServices();
      const spaceId = request.spaceId;
      const namespace = deps.spaces.spacesService.spaceIdToNamespace(spaceId);

      const { type } = request.query;

      let savedObjects: SavedObject[] = [];
      const finder = await encryptedSavedObjects
        .getClient({
          includedHiddenTypes: [type],
        })
        .createPointInTimeFinderDecryptedAsInternalUser({
          type,
          ...(namespace ? { namespaces: [namespace] } : undefined),
        });

      for await (const result of finder.find()) {
        savedObjects = [...savedObjects, ...result.saved_objects];
      }

      await finder.close();

      try {
        return response.ok({
          body: { saved_objects: savedObjects },
        });
      } catch (err) {
        return response.customError({ body: err, statusCode: 500 });
      }
    }
  );

  router.get(
    {
      path: '/api/hidden_saved_objects/_find',
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: {
        query: z.strictObject({
          per_page: z.coerce.number().min(0).max(Number.MAX_SAFE_INTEGER).default(20),
          page: z.coerce.number().min(0).max(Number.MAX_SAFE_INTEGER).default(1),
          type: z.union([z.string(), z.array(z.string())]),
          search: z.string().optional(),
          default_search_operator: z.enum(['OR', 'AND']).default('OR'),
          search_fields: z.union([z.string(), z.array(z.string())]).optional(),
          sort_field: z.string().optional(),
          has_reference: z
            .object({
              type: z.string(),
              id: z.string(),
            })
            .optional(),
          fields: z.union([z.string(), z.array(z.string())]).optional(),
          filter: z.string().optional(),
        }),
      },
    },
    async (context, request, response) => {
      const query = request.query;
      const [{ savedObjects }] = await core.getStartServices();
      return response.ok({
        body: await savedObjects
          .getScopedClient(request, { includedHiddenTypes: hiddenTypes })
          .find({
            perPage: query.per_page,
            page: query.page,
            type: Array.isArray(query.type) ? query.type : [query.type],
            search: query.search,
            defaultSearchOperator: query.default_search_operator,
            searchFields:
              typeof query.search_fields === 'string' ? [query.search_fields] : query.search_fields,
            sortField: query.sort_field,
            hasReference: query.has_reference,
            fields: typeof query.fields === 'string' ? [query.fields] : query.fields,
            filter: query.filter,
          }),
      });
    }
  );

  router.get(
    {
      path: '/api/hidden_saved_objects/{type}/{id}',
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: { params: (value) => ({ value }) },
    },
    async (context, request, response) => {
      const [{ savedObjects }] = await core.getStartServices();
      return response.ok({
        body: await savedObjects
          .getScopedClient(request, { includedHiddenTypes: hiddenTypes })
          .get(request.params.type, request.params.id),
      });
    }
  );
  router.post(
    {
      path: '/api/hidden_saved_objects/{type}',
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: {
        params: z.strictObject({
          type: z.string(),
          id: z.string().optional(),
        }),
        query: z.strictObject({
          overwrite: BooleanFromString.default(false),
        }),
        body: z.strictObject({
          attributes: z.record(z.string(), z.any()),
          migrationVersion: z.record(z.string(), z.string()).optional(),
          references: z
            .array(
              z.strictObject({
                name: z.string(),
                type: z.string(),
                id: z.string(),
              })
            )
            .optional(),
        }),
      },
    },
    async (context, request, response) => {
      const [{ savedObjects }] = await core.getStartServices();
      const { type, id } = request.params;
      const { attributes, migrationVersion, references } = request.body as any;
      const options = { id, migrationVersion, references };
      const so = await savedObjects
        .getScopedClient(request, { includedHiddenTypes: hiddenTypes })
        .create(type, attributes, options);
      return response.ok({
        body: so,
      });
    }
  );
  router.put(
    {
      path: '/api/hidden_saved_objects/{type}/{id}',
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: {
        params: z.strictObject({
          type: z.string(),
          id: z.string(),
        }),
        body: z.strictObject({
          attributes: z.record(z.string(), z.any()),
          version: z.string().optional(),
          references: z
            .array(
              z.strictObject({
                name: z.string(),
                type: z.string(),
                id: z.string(),
              })
            )
            .optional(),
        }),
      },
    },
    router.handleLegacyErrors(async (context, request, response) => {
      const [{ savedObjects }] = await core.getStartServices();
      const { type, id } = request.params as any;
      const { attributes, version, references } = request.body as any;
      const options = { version, references };
      return response.ok({
        body: await savedObjects
          .getScopedClient(request, { includedHiddenTypes: hiddenTypes })
          .update(type, id, attributes, options),
      });
    })
  );
  router.post(
    {
      path: '/api/hidden_saved_objects/_bulk_get',
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: {
        body: z.array(
          z.strictObject({
            type: z.string(),
            id: z.string(),
            fields: z.array(z.string()).optional(),
          })
        ),
      },
    },
    async (context, request, response) => {
      const [{ savedObjects }] = await core.getStartServices();
      return response.ok({
        body: await savedObjects
          .getScopedClient(request, { includedHiddenTypes: hiddenTypes })
          .bulkGet(request.body as any),
      });
    }
  );
  router.post(
    {
      path: '/api/hidden_saved_objects/_bulk_create',
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: {
        body: z.array(
          z.strictObject({
            type: z.string(),
            id: z.string().optional(),
            attributes: z.record(z.string(), z.any()),
            version: z.string().optional(),
            migrationVersion: z.record(z.string(), z.string()).optional(),
            references: z
              .array(
                z.strictObject({
                  name: z.string(),
                  type: z.string(),
                  id: z.string(),
                })
              )
              .optional(),
          })
        ),
      },
    },
    async (context, request, response) => {
      const [{ savedObjects }] = await core.getStartServices();
      return response.ok({
        body: await savedObjects
          .getScopedClient(request, { includedHiddenTypes: hiddenTypes })
          .bulkCreate(request.body as any),
      });
    }
  );
  router.put(
    {
      path: '/api/hidden_saved_objects/_bulk_update',
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: {
        body: schema.arrayOf(
          schema.object({
            type: schema.string(),
            id: schema.string(),
            attributes: schema.recordOf(schema.string(), schema.any()),
            version: schema.maybe(schema.string()),
          })
        ),
      },
    },
    async (context, request, response) => {
      const [{ savedObjects }] = await core.getStartServices();
      return response.ok({
        body: await savedObjects
          .getScopedClient(request, { includedHiddenTypes: hiddenTypes })
          .bulkUpdate(request.body),
      });
    }
  );
}
