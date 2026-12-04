/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, waitFor } from '@testing-library/react';
import { getUserConversationsExist, useAssistantContext } from '@kbn/elastic-assistant';
import { useMigrateConversationsFromLocalStorage } from './use_migrate_conversation_from_local_storage';
import { createConversations } from './create_conversation';
import { APP_ID } from '../../../common';
import { LOCAL_STORAGE_KEY } from '../helpers';
import { useKibana } from '../../common/lib/kibana';
import { licenseService } from '../../common/hooks/use_license';

jest.mock('@kbn/elastic-assistant', () => ({
  getUserConversationsExist: jest.fn(),
  useAssistantContext: jest.fn(),
}));
jest.mock('./create_conversation');
jest.mock('../../common/lib/kibana');
jest.mock('../../common/hooks/use_license', () => ({
  licenseService: { isEnterprise: jest.fn() },
}));

const mockGetUserConversationsExist = getUserConversationsExist as jest.Mock;
const mockUseAssistantContext = useAssistantContext as jest.Mock;
const mockCreateConversations = createConversations as jest.Mock;
const mockUseKibana = useKibana as jest.Mock;
const mockIsEnterprise = licenseService.isEnterprise as jest.Mock;

const LOCAL_CONVERSATIONS_KEY = `${APP_ID}.${LOCAL_STORAGE_KEY}`;

describe('useMigrateConversationsFromLocalStorage', () => {
  const storageGet = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsEnterprise.mockReturnValue(true);
    mockUseAssistantContext.mockReturnValue({
      assistantAvailability: { isAssistantEnabled: true, hasAssistantPrivilege: true },
      currentUser: undefined,
    });
    mockUseKibana.mockReturnValue({
      services: { http: {}, notifications: {}, storage: { get: storageGet } },
    });
    mockGetUserConversationsExist.mockResolvedValue(false);
  });

  it('does not call the server when there are no conversations in local storage', async () => {
    storageGet.mockReturnValue(null);

    renderHook(() => useMigrateConversationsFromLocalStorage());

    await waitFor(() => expect(storageGet).toHaveBeenCalledWith(LOCAL_CONVERSATIONS_KEY));
    expect(mockGetUserConversationsExist).not.toHaveBeenCalled();
    expect(mockCreateConversations).not.toHaveBeenCalled();
  });

  it('migrates conversations from local storage when the user has none on the server', async () => {
    storageGet.mockReturnValue({ 'Alert summary': { messages: [{ content: 'hi' }] } });

    renderHook(() => useMigrateConversationsFromLocalStorage());

    await waitFor(() => expect(mockCreateConversations).toHaveBeenCalled());
    expect(mockGetUserConversationsExist).toHaveBeenCalled();
  });

  it('does not migrate when the user already has conversations on the server', async () => {
    storageGet.mockReturnValue({ 'Alert summary': { messages: [{ content: 'hi' }] } });
    mockGetUserConversationsExist.mockResolvedValue(true);

    renderHook(() => useMigrateConversationsFromLocalStorage());

    await waitFor(() => expect(mockGetUserConversationsExist).toHaveBeenCalled());
    expect(mockCreateConversations).not.toHaveBeenCalled();
  });

  it('does not call the server without the assistant privilege', async () => {
    storageGet.mockReturnValue({ 'Alert summary': { messages: [{ content: 'hi' }] } });
    mockUseAssistantContext.mockReturnValue({
      assistantAvailability: { isAssistantEnabled: true, hasAssistantPrivilege: false },
      currentUser: undefined,
    });

    renderHook(() => useMigrateConversationsFromLocalStorage());

    await waitFor(() => expect(storageGet).toHaveBeenCalled());
    expect(mockGetUserConversationsExist).not.toHaveBeenCalled();
  });
});
