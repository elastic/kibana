/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { RecordedFutureConnector } from './recorded_future';
import { API, ctx, httpError, mockClient, ok } from './test_helpers';

describe('RecordedFutureConnector', () => {
  it('ships for Agent Builder and Workflows with no inbound events', () => {
    expect(RecordedFutureConnector.metadata.id).toBe('.recorded_future');
    expect(RecordedFutureConnector.metadata.supportedFeatureIds).toEqual([
      'agentBuilder',
      'workflows',
    ]);
    expect(RecordedFutureConnector).not.toHaveProperty('events');
  });

  it('sends the API token in the X-RFToken header', () => {
    expect(RecordedFutureConnector.auth?.types).toEqual([
      expect.objectContaining({ type: 'api_key_header', defaults: { headerField: 'X-RFToken' } }),
    ]);
  });

  it('exposes the actions with a scope, and keeps the list removal away from agents', () => {
    const { actions } = RecordedFutureConnector;
    expect(Object.keys(actions).sort()).toEqual([
      'addEntityToList',
      'enrichIndicator',
      'fetchAnalystNotes',
      'getAlert',
      'getListEntities',
      'getPlaybookAlert',
      'removeEntityFromList',
      'searchAlertRules',
      'searchAlerts',
      'searchDetectionRules',
      'searchIdentityCredentials',
      'searchLists',
      'searchPlaybookAlerts',
      'updateAlertStatus',
      'updatePlaybookAlert',
    ]);
    expect(
      Object.fromEntries(Object.entries(actions).map(([name, { scope }]) => [name, scope]))
    ).toEqual(
      expect.objectContaining({
        updateAlertStatus: 'destroy',
        updatePlaybookAlert: 'destroy',
        addEntityToList: 'destroy',
        removeEntityFromList: 'destroy',
        enrichIndicator: 'read',
        searchIdentityCredentials: 'read',
      })
    );
    const notTools = Object.entries(actions)
      .filter(([, { isTool }]) => !isTool)
      .map(([name]) => name);
    expect(notTools).toEqual(['removeEntityFromList']);
  });

  describe('test', () => {
    const { test } = RecordedFutureConnector;

    it('is enabled and searches for one list', async () => {
      mockClient.post.mockResolvedValue(ok([]));

      expect(test?.enabled).toBe(true);
      await expect(test?.handler(ctx)).resolves.toEqual({
        message: 'Connected to Recorded Future',
      });
      expect(mockClient.post).toHaveBeenCalledWith(`${API}/list/search`, { limit: 1 });
    });

    it('fails when the answer is not a list result, such as an HTML page', async () => {
      mockClient.post.mockResolvedValue(ok('<html>Sign in</html>'));

      await expect(test?.handler(ctx)).rejects.toThrow(
        'Recorded Future answered the list search without a list; check the API token'
      );
    });

    it('fails when Recorded Future rejects the token', async () => {
      mockClient.post.mockRejectedValue(httpError(401, { message: 'Unauthorized' }));

      await expect(test?.handler(ctx)).rejects.toMatchObject({ response: { status: 401 } });
    });
  });
});
