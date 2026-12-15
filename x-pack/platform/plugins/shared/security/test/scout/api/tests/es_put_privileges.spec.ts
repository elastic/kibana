/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';

import { apiTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

const application = `scout_privileges_${randomUUID()}`;

apiTest.describe('Elasticsearch application privileges', { tag: tags.stateful.classic }, () => {
  apiTest.afterAll(async ({ esClient }) => {
    await esClient.security.deletePrivileges(
      { application, name: ['all', 'read', 'other'] },
      { ignore: [404] }
    );
  });

  apiTest('creates and updates privileges', async ({ esClient }) => {
    const created = await esClient.security.putPrivileges({
      body: {
        [application]: {
          all: { application, name: 'all', actions: ['action:*'], metadata: {} },
          read: {
            application,
            name: 'read',
            actions: ['action:readAction1', 'action:readAction2'],
            metadata: {},
          },
        },
      },
    });
    expect(created).toStrictEqual({
      [application]: { all: { created: true }, read: { created: true } },
    });

    const updated = await esClient.security.putPrivileges({
      body: {
        [application]: {
          read: {
            application,
            name: 'read',
            actions: ['action:readAction1', 'action:readAction4'],
            metadata: {},
          },
          other: {
            application,
            name: 'other',
            actions: ['action:otherAction1'],
            metadata: {},
          },
        },
      },
    });
    expect(updated).toStrictEqual({
      [application]: { other: { created: true }, read: { created: false } },
    });

    const retrieved = await esClient.security.getPrivileges({ application });
    expect(retrieved).toStrictEqual({
      [application]: {
        all: { application, name: 'all', actions: ['action:*'], metadata: {} },
        read: {
          application,
          name: 'read',
          actions: ['action:readAction1', 'action:readAction4'],
          metadata: {},
        },
        other: {
          application,
          name: 'other',
          actions: ['action:otherAction1'],
          metadata: {},
        },
      },
    });
  });
});
