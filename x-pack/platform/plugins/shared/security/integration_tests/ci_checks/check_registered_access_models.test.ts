/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ISavedObjectTypeRegistry } from '@kbn/core-saved-objects-server';
import {
  createRootWithCorePlugins,
  createTestServers,
  type TestElasticsearchUtils,
} from '@kbn/core-test-helpers-kbn-server';

// These tests fail on purpose when a Saved Object type changes how it controls access to single
// objects. To accept a change, run this file with `node scripts/jest_integration -u` and push the
// updated snapshot. Kibana Security owns this file, so the update brings in a Kibana Security
// review. The Saved Objects CI check still decides whether a policy change is allowed.
describe('checking the access models of all registered Saved Object types', () => {
  let esServer: TestElasticsearchUtils;
  let root: ReturnType<typeof createRootWithCorePlugins>;
  let typeRegistry: ISavedObjectTypeRegistry;

  beforeAll(async () => {
    const { startES } = createTestServers({
      adjustTimeout: (t: number) => jest.setTimeout(t),
    });

    esServer = await startES();
    root = createRootWithCorePlugins({}, { oss: false });
    await root.preboot();
    await root.setup();
    const coreStart = await root.start();
    typeRegistry = coreStart.savedObjects.getTypeRegistry();
  });

  afterAll(async () => {
    await root?.shutdown();
    await esServer?.stop();
  });

  // A type that registers an `accessPolicy` uses object-level security (OLS). The snapshot holds
  // the whole policy, so the diff shows the exact level, operation, or privilege that changed.
  it('detecting new, changed, and removed access policies', () => {
    const policies = Object.fromEntries(
      typeRegistry
        .getAllTypes()
        .flatMap(({ name, accessPolicy }) => (accessPolicy ? [[name, accessPolicy]] : []))
    );

    expect(policies).toMatchInlineSnapshot(`
      Object {
        "action": Object {
          "defaultGeneralAccess": "edit",
          "entryAccess": Array [
            "use",
          ],
          "generalAccess": Array [
            "none",
            "use",
            "edit",
          ],
          "operations": Object {
            "delete": Object {
              "access": "edit",
              "privileges": Object {
                "savedObject": Array [
                  Object {
                    "operation": "delete",
                    "type": "action",
                  },
                ],
              },
            },
            "edit": Object {
              "access": "edit",
              "privileges": Object {
                "savedObject": Array [
                  Object {
                    "operation": "update",
                    "type": "action",
                  },
                ],
              },
            },
            "execute": Object {
              "access": "use",
              "privileges": Object {
                "savedObject": Array [
                  Object {
                    "operation": "get",
                    "type": "action",
                  },
                  Object {
                    "operation": "create",
                    "type": "action_task_params",
                  },
                ],
              },
            },
            "view": Object {
              "access": "view",
              "privileges": Object {
                "savedObject": Array [
                  Object {
                    "operation": "get",
                    "type": "action",
                  },
                ],
              },
            },
          },
        },
      }
    `);
  });

  // `supportsAccessControl` turns on the older owner and `write_restricted` model, which OLS
  // replaces. A new type uses an `accessPolicy` instead.
  it('detecting types that use Saved Objects access control', () => {
    const types = typeRegistry
      .getAllTypes()
      .filter(({ supportsAccessControl }) => supportsAccessControl)
      .map(({ name }) => name)
      .sort();

    expect(types).toMatchInlineSnapshot(`
      Array [
        "dashboard",
      ]
    `);
  });
});
