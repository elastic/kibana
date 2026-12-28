/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core/server';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-internal/mocks';
import type { EncryptedSavedObjectsClient } from '@kbn/encrypted-saved-objects-plugin/server';
import { ACTION_POLICY_SAVED_OBJECT_TYPE } from '../../../saved_objects';
import { createSpacesServiceMock } from '../spaces_service/spaces_service.mock';
import { ActionPolicySavedObjectService } from './action_policy_saved_object_service';

/**
 * Creates a mock Encrypted Saved Objects plugin (getClient) for use in tests that need
 * getDecryptedAsInternalUser (e.g. ActionPolicyClient.getDecryptedAuth).
 */
export function createMockEncryptedSavedObjects(
  getDecryptedAttrs?: (id: string) => { apiKey: string; createdByUser: boolean } | null
) {
  const getDecryptedAsInternalUser = jest.fn().mockImplementation((_type: string, id: string) => {
    const attrs = getDecryptedAttrs?.(id);
    if (!attrs) return Promise.reject(new Error('not found'));
    return Promise.resolve({
      id,
      type: ACTION_POLICY_SAVED_OBJECT_TYPE,
      attributes: {
        apiKey: attrs.apiKey,
        apiKeyCreatedByUser: attrs.createdByUser,
        apiKeyOwner: 'test-user',
      },
      references: [],
    });
  });
  const createPointInTimeFinderDecryptedAsInternalUser = jest
    .fn()
    .mockResolvedValue({ async *find() {}, close: jest.fn() });
  return {
    getClient: jest.fn().mockReturnValue({
      getDecryptedAsInternalUser,
      createPointInTimeFinderDecryptedAsInternalUser,
    }),
  };
}

const createMockEncryptedSavedObjectsClient = (): jest.Mocked<EncryptedSavedObjectsClient> =>
  ({
    getDecryptedAsInternalUser: jest.fn(),
    createPointInTimeFinderDecryptedAsInternalUser: jest.fn(),
  }) as unknown as jest.Mocked<EncryptedSavedObjectsClient>;

export function createActionPolicySavedObjectService(): {
  actionPolicySavedObjectService: ActionPolicySavedObjectService;
  mockSavedObjectsClient: jest.Mocked<SavedObjectsClientContract>;
  mockEncryptedSavedObjectsClient: jest.Mocked<EncryptedSavedObjectsClient>;
  mockFindAllDecrypted: jest.SpyInstance<
    ReturnType<ActionPolicySavedObjectService['findAllDecrypted']>,
    Parameters<ActionPolicySavedObjectService['findAllDecrypted']>
  >;
} {
  const mockSavedObjectsClient = savedObjectsClientMock.create();
  const { spacesService } = createSpacesServiceMock();
  const mockEncryptedSavedObjectsClient = createMockEncryptedSavedObjectsClient();

  const actionPolicySavedObjectService = new ActionPolicySavedObjectService(
    mockSavedObjectsClient,
    spacesService,
    mockEncryptedSavedObjectsClient
  );

  const mockFindAllDecrypted = jest
    .spyOn(actionPolicySavedObjectService, 'findAllDecrypted')
    .mockResolvedValue([]);

  return {
    actionPolicySavedObjectService,
    mockSavedObjectsClient,
    mockEncryptedSavedObjectsClient,
    mockFindAllDecrypted,
  };
}
