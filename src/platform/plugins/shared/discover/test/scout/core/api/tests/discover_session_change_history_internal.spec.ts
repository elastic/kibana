/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { apiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { DISCOVER_SESSION_INTERNAL_API_BASE_PATH } from '../../../../../common/constants';
import { getDiscoverSessionHistoryService } from '../fixtures/change_history';
import {
  BASE_HEADERS,
  buildSession,
  cleanUpSessions,
  createId,
  HISTORY_TEST_TAGS,
} from '../fixtures/constants';

// These run as a signed-in user with a browser-style session, like the Discover UI does, so they
// do not depend on API key provisioning.
apiTest.describe(
  'Discover session change history through the internal routes',
  { tag: HISTORY_TEST_TAGS },
  () => {
    const sessionIds: string[] = [];

    apiTest.afterEach(async ({ kbnClient, esClient, config }) => {
      await cleanUpSessions({
        kbnClient,
        history: getDiscoverSessionHistoryService({ esClient, config }),
        sessionIds,
      });
      sessionIds.length = 0;
    });

    const getWriterHeaders = async (samlAuth: {
      asInteractiveUser: (role: object) => Promise<{ cookieHeader: Record<string, string> }>;
    }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser({
        elasticsearch: { cluster: [] },
        kibana: [{ base: [], feature: { discover: ['all'] }, spaces: ['*'] }],
      });
      return {
        cookieHeader,
        headers: { ...BASE_HEADERS, 'elastic-api-version': '1', ...cookieHeader },
      };
    };

    apiTest(
      'records the signed-in user as the actor',
      async ({ apiClient, esClient, config, samlAuth }) => {
        const history = getDiscoverSessionHistoryService({ esClient, config });
        const id = createId('history-internal');
        sessionIds.push(id);
        const { cookieHeader, headers } = await getWriterHeaders(samlAuth);
        const url = `${DISCOVER_SESSION_INTERNAL_API_BASE_PATH}/${id}`;

        const me = await apiClient.get('/internal/security/me', {
          headers: { ...BASE_HEADERS, ...cookieHeader },
          responseType: 'json',
        });
        expect(me).toHaveStatusCode(200);

        expect(
          await apiClient.put(url, {
            headers,
            body: buildSession('Internal'),
            responseType: 'json',
          })
        ).toHaveStatusCode(201);
        expect(
          await apiClient.put(url, {
            headers,
            body: buildSession('Internal v2'),
            responseType: 'json',
          })
        ).toHaveStatusCode(200);

        const events = await history.waitForAtLeast(id, 2);

        expect(events.map((event) => event.object.sequence)).toStrictEqual([1, 2]);
        // The events identify the signed-in user rather than an API key
        expect(events.map((event) => event.user?.name)).toStrictEqual([
          me.body.username,
          me.body.username,
        ]);
      }
    );

    apiTest(
      'keeps an explicit inline data view ID in the recorded snapshot',
      async ({ apiClient, esClient, config, samlAuth }) => {
        const history = getDiscoverSessionHistoryService({ esClient, config });
        const id = createId('history-inline-id');
        sessionIds.push(id);
        const { headers } = await getWriterHeaders(samlAuth);
        const url = `${DISCOVER_SESSION_INTERNAL_API_BASE_PATH}/${id}`;
        const sessionWithInlineId = (title: string, inlineId: string) => ({
          title,
          tabs: [
            {
              id: 'main',
              label: 'Main',
              data_source: { type: 'data_view_spec', index_pattern: 'logs-*', id: inlineId },
            },
          ],
        });

        expect(
          await apiClient.put(url, {
            headers,
            body: sessionWithInlineId('Classic', 'inline-id-one'),
            responseType: 'json',
          })
        ).toHaveStatusCode(201);
        // Changing only the inline ID is a real change: it advances the sequence and is recorded
        expect(
          await apiClient.put(url, {
            headers,
            body: sessionWithInlineId('Classic', 'inline-id-two'),
            responseType: 'json',
          })
        ).toHaveStatusCode(200);

        const events = await history.waitForAtLeast(id, 2);

        expect(events.map((event) => event.object.sequence)).toStrictEqual([1, 2]);
        expect(events[0].object.snapshot).toMatchObject({
          tabs: [{ data_source: { type: 'data_view_spec', id: 'inline-id-one' } }],
        });
        expect(events[1].object.snapshot).toMatchObject({
          tabs: [{ data_source: { type: 'data_view_spec', id: 'inline-id-two' } }],
        });
      }
    );
  }
);
