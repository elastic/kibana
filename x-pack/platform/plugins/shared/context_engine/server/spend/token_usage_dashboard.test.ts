/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import { isTokenUsageDashboardReadable } from './token_usage_dashboard';

describe('isTokenUsageDashboardReadable', () => {
  const client = savedObjectsClientMock.create();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('is true when the dashboard can be read', async () => {
    client.get.mockResolvedValue({
      id: 'kibana-inference-token-usage',
      type: 'dashboard',
      attributes: {},
      references: [],
    });

    await expect(isTokenUsageDashboardReadable(client)).resolves.toBe(true);
    expect(client.get).toHaveBeenCalledWith('dashboard', 'kibana-inference-token-usage');
  });

  it('is false when the dashboard does not exist in the space', async () => {
    client.get.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError(
        'dashboard',
        'kibana-inference-token-usage'
      )
    );

    await expect(isTokenUsageDashboardReadable(client)).resolves.toBe(false);
  });

  it('is false when the user may not read it', async () => {
    client.get.mockRejectedValue(SavedObjectsErrorHelpers.decorateForbiddenError(new Error('no')));

    await expect(isTokenUsageDashboardReadable(client)).resolves.toBe(false);
  });

  it('is false when the lookup fails', async () => {
    client.get.mockRejectedValue(new Error('boom'));

    await expect(isTokenUsageDashboardReadable(client)).resolves.toBe(false);
  });
});
