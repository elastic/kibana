/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { render, screen } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { AgentAccessControlMode } from '@kbn/agent-builder-common';
import { AgentForm } from './agent_form';
import type { AgentEditState } from '../../../hooks/agents/use_agent_edit';

const mockSubmit = jest.fn();

const editModeState: AgentEditState = {
  id: 'test-agent-id',
  name: 'Test Agent',
  description: 'Test description',
  access_control: { access_mode: AgentAccessControlMode.Public, entries: [] },
  labels: [],
  avatar_color: '',
  avatar_symbol: '',
  configuration: {
    instructions: '',
    tools: [{ tool_ids: [] }],
    workflow_ids: [],
  },
};

/** State used for create mode (no editingAgentId): empty id, name, description */
const createModeState: AgentEditState = {
  ...editModeState,
  id: '',
  name: '',
  description: '',
};

jest.mock('../../../hooks/agents/use_agent_edit', () => ({
  useAgentEdit: jest.fn(),
}));

// The settings tab's AI indices section reads a ui setting this test's Kibana context does not
// provide. Off keeps the section out of the way; it has its own tests.
jest.mock('../../../hooks/use_is_context_engine_enabled', () => ({
  useIsContextEngineEnabled: () => false,
}));

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      uiSettings: { get: () => false },
      notifications: { toasts: { addSuccess: jest.fn(), addDanger: jest.fn() } },
      http: {},
      overlays: { openConfirm: jest.fn().mockResolvedValue(true) },
      application: { navigateToUrl: jest.fn() },
      appParams: { history: { replace: jest.fn(), push: jest.fn() } },
    },
  }),
}));

jest.mock('../../../hooks/use_navigation', () => ({
  useNavigation: () => ({
    navigateToAgentBuilderUrl: jest.fn(),
  }),
}));

jest.mock('../../../hooks/use_agent_builder_service', () => ({
  useAgentBuilderServices: () => ({
    docLinksService: { agentBuilderAgents: 'https://docs.example.com/agents' },
    agentService: { list: jest.fn().mockResolvedValue([]) },
  }),
}));

jest.mock('../../../hooks/use_ui_privileges', () => ({
  useUiPrivileges: () => ({ manageAgents: true, isAdmin: false }),
}));

jest.mock('../../../hooks/tools/use_tools', () => ({
  useToolsService: () => ({ tools: [], isLoading: false, error: undefined }),
}));

jest.mock('../../../hooks/use_experimental_features', () => ({
  useExperimentalFeatures: () => false,
}));

jest.mock('@kbn/unsaved-changes-prompt', () => ({
  useUnsavedChangesPrompt: () => {},
}));

const { useAgentEdit } = jest.requireMock('../../../hooks/agents/use_agent_edit');

const renderWithIntl = (ui: React.ReactElement) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <IntlProvider locale="en">{ui}</IntlProvider>
    </QueryClientProvider>
  );
};

describe('AgentForm', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useAgentEdit as jest.Mock).mockImplementation(
      ({ editingAgentId }: { editingAgentId?: string }) => {
        const state: AgentEditState = !editingAgentId ? createModeState : { ...editModeState };
        return {
          state,
          isLoading: false,
          isSubmitting: false,
          submit: mockSubmit,
          tools: [],
          skills: [],
          plugins: [],
          error: undefined,
        };
      }
    );
  });

  it('displays owner name in edit mode when agent has created_by with username', () => {
    (useAgentEdit as jest.Mock).mockReturnValue({
      state: {
        ...editModeState,
        created_by: { id: 'user-1', username: 'test-owner' },
      },
      isLoading: false,
      isSubmitting: false,
      submit: mockSubmit,
      tools: [],
      skills: [],
      plugins: [],
      error: undefined,
    });

    renderWithIntl(<AgentForm editingAgentId="test-agent-id" onDelete={jest.fn()} />);

    expect(screen.getByTestId('agentFormOwnerLabel')).toBeInTheDocument();
    expect(screen.getByText('Owner: test-owner')).toBeInTheDocument();
  });

  it('does not display owner label in edit mode when agent has no created_by username', () => {
    (useAgentEdit as jest.Mock).mockReturnValue({
      state: editModeState,
      isLoading: false,
      isSubmitting: false,
      submit: mockSubmit,
      tools: [],
      skills: [],
      plugins: [],
      error: undefined,
    });

    renderWithIntl(<AgentForm editingAgentId="test-agent-id" onDelete={jest.fn()} />);

    expect(screen.queryByTestId('agentFormOwnerLabel')).not.toBeInTheDocument();
  });

  it('does not display owner label in create mode', () => {
    (useAgentEdit as jest.Mock).mockReturnValue({
      state: {
        ...createModeState,
        created_by: { id: 'user-1', username: 'current-user' },
      },
      isLoading: false,
      isSubmitting: false,
      submit: mockSubmit,
      tools: [],
      skills: [],
      plugins: [],
      error: undefined,
    });

    renderWithIntl(<AgentForm />);

    expect(screen.queryByTestId('agentFormOwnerLabel')).not.toBeInTheDocument();
  });

  it('displays the Managed badge in edit mode when the agent has a non-chat type', () => {
    (useAgentEdit as jest.Mock).mockReturnValue({
      state: editModeState,
      agentType: 'platform.nightshift.investigation-type',
      isLoading: false,
      isSubmitting: false,
      submit: mockSubmit,
      tools: [],
      skills: [],
      plugins: [],
      error: undefined,
    });

    renderWithIntl(<AgentForm editingAgentId="test-agent-id" onDelete={jest.fn()} />);

    expect(screen.getByTestId('agentBuilderAgentPreconfiguredTypeBadge')).toBeInTheDocument();
  });

  it('does not display the Managed badge for a chat-type agent', () => {
    (useAgentEdit as jest.Mock).mockReturnValue({
      state: editModeState,
      agentType: 'chat',
      isLoading: false,
      isSubmitting: false,
      submit: mockSubmit,
      tools: [],
      skills: [],
      plugins: [],
      error: undefined,
    });

    renderWithIntl(<AgentForm editingAgentId="test-agent-id" onDelete={jest.fn()} />);

    expect(screen.queryByTestId('agentBuilderAgentPreconfiguredTypeBadge')).not.toBeInTheDocument();
  });

  it('populates cloned agent inputs on the first commit after loading under createRoot', () => {
    const clonedState: AgentEditState = {
      ...editModeState,
      id: 'test_agent_3',
      name: 'Test Agent 2',
    };
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const prevActEnv = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
      .IS_REACT_ACT_ENVIRONMENT;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const renderTree = () => (
      <QueryClientProvider client={queryClient}>
        <IntlProvider locale="en">
          <AgentForm />
        </IntlProvider>
      </QueryClientProvider>
    );

    try {
      (useAgentEdit as jest.Mock).mockReturnValue({
        state: createModeState,
        isLoading: true,
        isSubmitting: false,
        submit: mockSubmit,
        tools: [],
        skills: [],
        plugins: [],
        error: undefined,
      });

      flushSync(() => {
        root.render(renderTree());
      });
      expect(
        container.querySelector('[data-test-subj="agentSettingsDisplayNameInput"]')
      ).toBeNull();

      (useAgentEdit as jest.Mock).mockReturnValue({
        state: clonedState,
        isLoading: false,
        isSubmitting: false,
        submit: mockSubmit,
        tools: [],
        skills: [],
        plugins: [],
        error: undefined,
      });

      // Flush the loading -> loaded commit before passive useEffect runs.
      flushSync(() => {
        root.render(renderTree());
      });

      const nameInput = container.querySelector<HTMLInputElement>(
        '[data-test-subj="agentSettingsDisplayNameInput"]'
      );
      const idInput = container.querySelector<HTMLInputElement>(
        '[data-test-subj="agentSettingsIdInput"]'
      );
      expect(nameInput?.value).toBe('Test Agent 2');
      expect(idInput?.value).toBe('test_agent_3');
    } finally {
      flushSync(() => {
        root.unmount();
      });
      container.remove();
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    }
  });
});
