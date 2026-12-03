/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { CoreSetup } from '@kbn/core/server';
import { fromKueryExpression } from '@kbn/es-query';
import type {
  SavedObject,
  SavedObjectsAccessRuleContext,
  SavedObjectsTypeAccessRules,
} from '@kbn/core-saved-objects-server';

/** Test-only type whose objects marked `private` are visible only to the users listed in `assignees`. */
export const ACCESS_RULES_TYPE = 'access_rules_test_type';

interface AccessRulesTestAttributes {
  title: string;
  private: boolean;
  assignees: string[];
}

const isVisibleTo = (
  { user }: SavedObjectsAccessRuleContext,
  { attributes }: SavedObject<AccessRulesTestAttributes>
): boolean => {
  const uid = user?.profile_uid;
  return !attributes.private || (uid !== undefined && (attributes.assignees ?? []).includes(uid));
};

const createAccessRules = (
  getStartServices: CoreSetup['getStartServices']
): SavedObjectsTypeAccessRules<AccessRulesTestAttributes> => {
  // Rules are registered at setup but may need start services; they resolve them lazily.
  const ready = async () => {
    await getStartServices();
  };
  return {
    getReadFilter: async ({ user }) => {
      await ready();
      const notPrivate = `not ${ACCESS_RULES_TYPE}.attributes.private:true`;
      const uid = user?.profile_uid;
      return fromKueryExpression(
        uid ? `${notPrivate} or ${ACCESS_RULES_TYPE}.attributes.assignees:"${uid}"` : notPrivate
      );
    },
    canRead: async (context, objects) => {
      await ready();
      return objects.map((object) => isVisibleTo(context, object));
    },
    canWrite: async (context, _operation, storedObjects) => {
      await ready();
      return storedObjects.map((object) => isVisibleTo(context, object));
    },
  };
};

/** Registers the test type and routes that use the internal repository, which skips access rules. */
export const registerAccessRulesTestType = (core: CoreSetup) => {
  core.savedObjects.registerType<AccessRulesTestAttributes>({
    name: ACCESS_RULES_TYPE,
    hidden: false,
    namespaceType: 'single',
    management: {
      importableAndExportable: true,
      getTitle: ({ attributes }) => attributes.title,
    },
    mappings: {
      dynamic: false,
      properties: {
        title: { type: 'text' },
        private: { type: 'boolean' },
        assignees: { type: 'keyword' },
      },
    },
    accessRules: createAccessRules(core.getStartServices),
  });

  const getInternalRepository = async () => {
    const [coreStart] = await core.getStartServices();
    return coreStart.savedObjects.createInternalRepository();
  };

  const router = core.http.createRouter();
  const security = {
    authz: { enabled: false, reason: 'Test route using the internal repository' },
  } as const;

  router.post(
    {
      path: '/access_rules_test/internal/_seed',
      security,
      validate: {
        body: schema.object({
          objects: schema.arrayOf(
            schema.object({
              id: schema.string(),
              title: schema.string(),
              private: schema.boolean(),
              assignees: schema.arrayOf(schema.string(), { maxSize: 10 }),
            }),
            { maxSize: 100 }
          ),
        }),
      },
    },
    async (context, request, response) => {
      const repository = await getInternalRepository();
      const result = await repository.bulkCreate(
        request.body.objects.map(({ id, ...attributes }) => ({
          type: ACCESS_RULES_TYPE,
          id,
          attributes,
        })),
        { overwrite: true, refresh: 'wait_for' }
      );
      return response.ok({ body: result });
    }
  );

  router.get(
    {
      path: '/access_rules_test/internal/_find',
      security,
      validate: false,
    },
    async (context, request, response) => {
      const repository = await getInternalRepository();
      return response.ok({
        body: await repository.find({ type: ACCESS_RULES_TYPE, perPage: 100 }),
      });
    }
  );

  router.get(
    {
      path: '/access_rules_test/internal/{id}',
      security,
      validate: { params: schema.object({ id: schema.string() }) },
    },
    async (context, request, response) => {
      const repository = await getInternalRepository();
      return response.ok({ body: await repository.get(ACCESS_RULES_TYPE, request.params.id) });
    }
  );
};
