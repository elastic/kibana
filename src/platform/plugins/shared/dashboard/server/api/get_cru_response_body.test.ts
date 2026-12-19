/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { SavedObject } from '@kbn/core-saved-objects-api-server';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import type { DashboardSavedObjectAttributes } from '../dashboard_saved_object';
import { getDashboardCRUResponseBody } from './get_cru_response_body';
import { transformDashboardOut } from './transforms';

jest.mock('./transforms', () => ({
  transformDashboardOut: jest.fn().mockResolvedValue({
    dashboardState: { title: 'Test' },
    warnings: [],
  }),
}));

jest.mock('./scope_tooling', () => ({
  stripUnmappedKeys: jest.fn((data) => ({ data, warnings: [] })),
}));

const savedObject = {
  id: 'dashboard-id',
  type: 'dashboard',
  attributes: { title: 'Test' },
  references: [],
} as unknown as SavedObject<DashboardSavedObjectAttributes>;

describe('getDashboardCRUResponseBody', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  test.each([
    ['read', true],
    ['create', false],
    ['update', false],
  ] as const)('%s replaces panels: %s', async (operation, replacesPanels) => {
    const savedObjectsClient = savedObjectsClientMock.create();
    const strictValidationSchema = jest.fn() as never;
    await getDashboardCRUResponseBody(savedObject, operation, strictValidationSchema, {
      savedObjectsClient,
    });

    expect(transformDashboardOut).toHaveBeenCalledWith(
      savedObject.attributes,
      savedObject.references,
      strictValidationSchema,
      {
        isDashboardAppRequest: false,
        replacePanels: replacesPanels,
        savedObjectsClient: replacesPanels ? savedObjectsClient : undefined,
      }
    );
  });
});
