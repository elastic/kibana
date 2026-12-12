/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import { randomUUID } from 'crypto';

import { apiTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { createEsClientForTesting } from '@kbn/test-es-server';

const suffix = randomUUID().replaceAll('-', '');
const application = `scout_has_privileges_${suffix}`;
const roleName = `scout_hp_read_${suffix}`;
const username = `scout_hp_user_${suffix}`;
const password = randomUUID();

apiTest.describe('Elasticsearch has application privileges', { tag: tags.stateful.classic }, () => {
  let userClient: Client;

  apiTest.beforeAll(async ({ config, esClient }) => {
    await esClient.security.putPrivileges({
      body: {
        [application]: {
          read: {
            application,
            name: 'read',
            actions: ['action:readAction1', 'action:readAction2'],
            metadata: {},
          },
        },
      },
    });
    await esClient.security.putRole({
      name: roleName,
      cluster: [],
      indices: [],
      applications: [{ application, privileges: ['read'], resources: ['*'] }],
    });
    await esClient.security.putUser({ username, password, roles: [roleName] });
    userClient = createEsClientForTesting({
      esUrl: config.hosts.elasticsearch,
      authOverride: { username, password },
      isCloud: config.isCloud,
    });
  });

  apiTest.beforeEach(async ({ esClient }) => {
    await esClient.security.putPrivileges({
      body: {
        [application]: {
          read: {
            application,
            name: 'read',
            actions: ['action:readAction1', 'action:readAction2'],
            metadata: {},
          },
        },
      },
    });
  });

  apiTest.afterAll(async ({ esClient }) => {
    await userClient?.close();
    await esClient.security.deleteUser({ username }, { ignore: [404] });
    await esClient.security.deleteRole({ name: roleName }, { ignore: [404] });
    await esClient.security.deletePrivileges({ application, name: ['read'] }, { ignore: [404] });
  });

  apiTest('returns true for the assigned privilege', async ({ esClient }) => {
    const privilege = await esClient.security.getPrivileges({ application });
    expect(privilege[application]?.read).toBeDefined();

    const response = await userClient.security.hasPrivileges({
      application: [{ application, privileges: ['read'], resources: ['*'] }],
    });
    expect(response).toStrictEqual({
      username,
      has_all_requested: true,
      cluster: {},
      index: {},
      application: { [application]: { '*': { read: true } } },
    });
  });

  apiTest('recognizes an action added to an existing privilege', async ({ esClient }) => {
    const request = () =>
      userClient.security.hasPrivileges({
        application: [{ application, privileges: ['action:a_new_privilege'], resources: ['*'] }],
      });

    expect(await request()).toStrictEqual({
      username,
      has_all_requested: false,
      cluster: {},
      index: {},
      application: { [application]: { '*': { 'action:a_new_privilege': false } } },
    });

    await esClient.security.putPrivileges({
      body: {
        [application]: {
          read: {
            application,
            name: 'read',
            actions: ['action:readAction1', 'action:readAction2', 'action:a_new_privilege'],
            metadata: {},
          },
        },
      },
    });
    expect(await request()).toStrictEqual({
      username,
      has_all_requested: true,
      cluster: {},
      index: {},
      application: { [application]: { '*': { 'action:a_new_privilege': true } } },
    });
  });
});
