/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import type { SelfClient } from '../../../../../common/self_client/self_client';
import type { SentinelArmResource } from '../../../../../../common/siem_migrations/model/vendor/rules/sentinel.gen';
import { createSentinelRuleMigration } from './create_sentinel_rule_migration';

const SCHEDULED_RULE: SentinelArmResource = {
  name: 'rule-guid',
  type: 'Microsoft.SecurityInsights/alertRules',
  kind: 'Scheduled',
  properties: {
    displayName: 'Suspicious Login Activity',
    query: 'SecurityEvent | where EventID == 4625',
    severity: 'Medium',
  },
};

describe('createSentinelRuleMigration', () => {
  const request = httpServerMock.createKibanaRequest();
  let callSelfClient: jest.MockedFunction<SelfClient>;

  beforeEach(() => {
    callSelfClient = jest.fn();
  });

  it('should create the migration then add the rules in one request', async () => {
    callSelfClient
      .mockResolvedValueOnce({ ok: true, status: 200, body: { migration_id: 'm1' } })
      .mockResolvedValueOnce({ ok: true, status: 200, body: { message: 'ok', count: 1 } })
      .mockResolvedValueOnce({ ok: true, status: 200, body: [] });

    const result = await createSentinelRuleMigration({
      callSelfClient,
      request,
      name: 'My migration',
      resources: [SCHEDULED_RULE],
    });

    expect(callSelfClient).toHaveBeenNthCalledWith(1, request, '/internal/siem_migrations/rules', {
      method: 'PUT',
      body: { name: 'My migration' },
    });
    expect(callSelfClient).toHaveBeenNthCalledWith(
      2,
      request,
      '/internal/siem_migrations/rules/m1/sentinel/rules',
      { method: 'POST', body: { resources: [SCHEDULED_RULE] } }
    );
    expect(callSelfClient).toHaveBeenNthCalledWith(
      3,
      request,
      '/internal/siem_migrations/rules/m1/resources/missing',
      { method: 'GET' }
    );
    expect(callSelfClient).toHaveBeenCalledTimes(3);
    expect(result).toEqual({ ok: true, migrationId: 'm1', count: 1, missingResources: [] });
  });

  it('should delete the migration when adding rules fails', async () => {
    callSelfClient
      .mockResolvedValueOnce({ ok: true, status: 200, body: { migration_id: 'm1' } })
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        message: 'Bad Request',
        body: { message: 'No Scheduled or NRT rules found in the provided JSON export' },
      })
      .mockResolvedValueOnce({ ok: true, status: 200, body: undefined });

    const result = await createSentinelRuleMigration({
      callSelfClient,
      request,
      name: 'My migration',
      resources: [SCHEDULED_RULE],
    });

    expect(callSelfClient).toHaveBeenNthCalledWith(
      3,
      request,
      '/internal/siem_migrations/rules/m1',
      { method: 'DELETE' }
    );
    expect(result).toEqual({
      ok: false,
      response: expect.objectContaining({
        status: 400,
        body: { message: 'No Scheduled or NRT rules found in the provided JSON export' },
      }),
    });
  });

  it('should return the add-rules error even when the delete fails', async () => {
    callSelfClient
      .mockResolvedValueOnce({ ok: true, status: 200, body: { migration_id: 'm1' } })
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        message: 'Bad Request',
        body: { message: 'No Scheduled or NRT rules found in the provided JSON export' },
      })
      .mockResolvedValueOnce({ ok: false, status: 500, message: 'Internal Server Error' });

    const result = await createSentinelRuleMigration({
      callSelfClient,
      request,
      name: 'My migration',
      resources: [SCHEDULED_RULE],
    });

    expect(result).toEqual({
      ok: false,
      response: expect.objectContaining({
        status: 400,
        body: { message: 'No Scheduled or NRT rules found in the provided JSON export' },
      }),
    });
  });

  it('should refuse an empty resources list without calling any route', async () => {
    await expect(
      createSentinelRuleMigration({ callSelfClient, request, name: 'My migration', resources: [] })
    ).rejects.toThrow('Can not create a migration without rules');

    expect(callSelfClient).not.toHaveBeenCalled();
  });

  it('should not roll back when the create call itself fails', async () => {
    callSelfClient.mockResolvedValueOnce({
      ok: false,
      status: 409,
      message: 'Conflict',
      body: { message: 'A migration with this name already exists' },
    });

    const result = await createSentinelRuleMigration({
      callSelfClient,
      request,
      name: 'My migration',
      resources: [SCHEDULED_RULE],
    });

    expect(callSelfClient).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      ok: false,
      response: expect.objectContaining({
        status: 409,
        body: { message: 'A migration with this name already exists' },
      }),
    });
  });

  it('should still succeed when listing missing resources fails', async () => {
    callSelfClient
      .mockResolvedValueOnce({ ok: true, status: 200, body: { migration_id: 'm1' } })
      .mockResolvedValueOnce({ ok: true, status: 200, body: { message: 'ok', count: 1 } })
      .mockResolvedValueOnce({ ok: false, status: 500, message: 'Internal Server Error' });

    const result = await createSentinelRuleMigration({
      callSelfClient,
      request,
      name: 'My migration',
      resources: [SCHEDULED_RULE],
    });

    // The migration is fully created; the watchlist report is advisory and must not roll it back.
    expect(callSelfClient).toHaveBeenCalledTimes(3);
    expect(result).toEqual({ ok: true, migrationId: 'm1', count: 1, missingResources: [] });
  });
});
