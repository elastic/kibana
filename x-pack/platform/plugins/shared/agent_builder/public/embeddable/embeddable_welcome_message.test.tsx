/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { I18nProvider } from '@kbn/i18n-react';
import { useGlobalUiSetting } from '@kbn/kibana-react-plugin/public';
import { HIDE_ANNOUNCEMENTS_ID } from '@kbn/management-settings-ids';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { storageKeys } from '../application/storage_keys';
import { EmbeddableWelcomeMessage } from './embeddable_welcome_message';

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useGlobalUiSetting: jest.fn(),
}));

jest.mock('../application/hooks/use_kibana', () => ({
  useKibana: () => ({ services: { application: { getUrlForApp: () => '/management' } } }),
}));

jest.mock('../application/hooks/use_agent_builder_service', () => ({
  useAgentBuilderServices: () => ({ docLinksService: { agentBuilder: '/docs' } }),
}));

jest.mock('../application/hooks/use_has_connectors_all_privileges', () => ({
  useHasConnectorsAllPrivileges: () => false,
}));

jest.mock('../application/hooks/use_is_any_conversation_streaming', () => ({
  useIsAnyConversationStreaming: () => false,
}));

jest.mock('../application/hooks/use_conversation_list', () => ({
  useConversationList: () => ({ total: 0, isLoading: false }),
}));

describe('EmbeddableWelcomeMessage', () => {
  const title = 'Welcome to our new agentic experience';

  afterEach(() => {
    localStorage.removeItem(storageKeys.welcomeMessageDismissed);
  });

  it('hides the banner without recording a dismissal when announcements are hidden', () => {
    jest.mocked(useGlobalUiSetting).mockReturnValue(true);
    render(<EmbeddableWelcomeMessage />, { wrapper: I18nProvider });

    expect(useGlobalUiSetting).toHaveBeenCalledWith(HIDE_ANNOUNCEMENTS_ID);
    expect(screen.queryByText(title)).toBeNull();
    expect(localStorage.getItem(storageKeys.welcomeMessageDismissed)).toBeNull();
  });

  it('shows the banner for a new user when announcements are enabled', () => {
    jest.mocked(useGlobalUiSetting).mockReturnValue(false);
    render(<EmbeddableWelcomeMessage />, { wrapper: I18nProvider });

    expect(screen.queryByText(title)).not.toBeNull();
  });

  it('respects a previous dismissal when announcements are enabled', () => {
    localStorage.setItem(storageKeys.welcomeMessageDismissed, 'true');
    jest.mocked(useGlobalUiSetting).mockReturnValue(false);
    render(<EmbeddableWelcomeMessage />, { wrapper: I18nProvider });

    expect(screen.queryByText(title)).toBeNull();
  });
});
