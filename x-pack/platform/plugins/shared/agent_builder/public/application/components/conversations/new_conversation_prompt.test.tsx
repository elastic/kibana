/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { render, screen, waitFor } from '@testing-library/react';
import { NewConversationPrompt } from './new_conversation_prompt';
import { useConversationContext } from '../../context/conversation/conversation_context';
import { useKibana } from '../../hooks/use_kibana';
import { useNowrapFitsContainer } from './use_nowrap_fits_container';

jest.mock('../../context/conversation/conversation_context', () => ({
  useConversationContext: jest.fn(),
}));

jest.mock('../../hooks/use_kibana', () => ({
  useKibana: jest.fn(),
}));

const mockEditorController = { replaceText: jest.fn(), focus: jest.fn() };

jest.mock('./conversation_input/conversation_input', () => ({
  ConversationInput: ({ editorControllerRef }: { editorControllerRef?: { current: unknown } }) => {
    if (editorControllerRef) {
      editorControllerRef.current = mockEditorController;
    }
    return <div data-test-subj="mockConversationInput" />;
  },
}));

const mockUseConversationStarters = jest.fn();
const mockStartersListProps = jest.fn();

jest.mock('./conversation_starters', () => ({
  useConversationStarters: () => mockUseConversationStarters(),
  ConversationStartersList: (props: unknown) => {
    mockStartersListProps(props);
    return <div data-test-subj="mockConversationStarters" />;
  },
}));

jest.mock('./use_typewriter_loop', () => ({
  useTypewriterLoop: ({ messages, enabled }: { messages: readonly string[]; enabled: boolean }) =>
    enabled && messages.length > 0 ? messages[0] : '',
}));

jest.mock('./use_nowrap_fits_container', () => ({
  useNowrapFitsContainer: jest.fn(() => true),
}));

const mockedUseConversationContext = jest.mocked(useConversationContext);
const mockedUseKibana = jest.mocked(useKibana);
const mockedUseNowrapFitsContainer = jest.mocked(useNowrapFitsContainer);

const mockGetActiveSpace = jest.fn();

const wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <EuiProvider>{children}</EuiProvider>
);

describe('NewConversationPrompt', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedUseConversationContext.mockReturnValue({
      isEmbeddedContext: false,
      conversationActions: {} as never,
    });
    mockGetActiveSpace.mockResolvedValue({ id: 'default', solution: 'classic' });
    mockedUseKibana.mockReturnValue({
      services: {
        plugins: {
          spaces: { getActiveSpace: mockGetActiveSpace },
        },
      },
    } as never);
    mockedUseNowrapFitsContainer.mockReturnValue(true);
    mockUseConversationStarters.mockReturnValue({
      starters: [{ label: 'first' }],
      source: 'default',
      isDisabled: false,
    });
  });

  it('renders the static greeting and typed capability slot', async () => {
    render(<NewConversationPrompt />, { wrapper });

    expect(screen.getByRole('heading', { name: 'How can I help you?' })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('agentBuilderWelcomeTypedText')).toHaveTextContent(
        'I can create dashboards'
      );
    });
    expect(screen.getByTestId('mockConversationInput')).toBeInTheDocument();
  });

  it('renders the conversation starters', async () => {
    render(<NewConversationPrompt />, { wrapper });

    expect(await screen.findByTestId('mockConversationStarters')).toBeInTheDocument();
  });

  it('tells the starters where they came from and the solution of the space', async () => {
    render(<NewConversationPrompt />, { wrapper });

    await waitFor(() =>
      expect(mockStartersListProps).toHaveBeenLastCalledWith(
        expect.objectContaining({ source: 'default', solution: 'classic' })
      )
    );
  });

  it('shows the starters in a row on the full screen and stacked in the flyout', async () => {
    render(<NewConversationPrompt />, { wrapper });
    await screen.findByTestId('mockConversationStarters');
    expect(mockStartersListProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ isStacked: false })
    );

    mockedUseConversationContext.mockReturnValue({
      isEmbeddedContext: true,
      conversationActions: {} as never,
    });
    render(<NewConversationPrompt />, { wrapper });

    expect(mockStartersListProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ isStacked: true })
    );
  });

  it('fills the input with the label of a starter without a prompt, and focuses it', async () => {
    render(<NewConversationPrompt />, { wrapper });
    await screen.findByTestId('mockConversationStarters');

    const { onSelect } = mockStartersListProps.mock.lastCall[0];
    onSelect({ label: 'first' });

    expect(mockEditorController.replaceText).toHaveBeenCalledWith('first');
    expect(mockEditorController.focus).toHaveBeenCalledTimes(1);
  });

  it('fills the input with the prompt of a starter instead of its label', async () => {
    render(<NewConversationPrompt />, { wrapper });
    await screen.findByTestId('mockConversationStarters');

    const { onSelect } = mockStartersListProps.mock.lastCall[0];
    onSelect({ label: 'first', prompt: 'Tell me about the first' });

    expect(mockEditorController.replaceText).toHaveBeenCalledWith('Tell me about the first');
  });

  it('renders no conversation starters when there are none', async () => {
    mockUseConversationStarters.mockReturnValue({
      starters: [],
      isDisabled: false,
    });

    render(<NewConversationPrompt />, { wrapper });

    expect(await screen.findByTestId('mockConversationInput')).toBeInTheDocument();
    expect(screen.queryByTestId('mockConversationStarters')).not.toBeInTheDocument();
  });

  it('renders Observability capability messages for oblt spaces', async () => {
    mockGetActiveSpace.mockResolvedValue({ id: 'oblt-space', solution: 'oblt' });

    render(<NewConversationPrompt />, { wrapper });

    await waitFor(() => {
      expect(screen.getByTestId('agentBuilderWelcomeTypedText')).toHaveTextContent(
        'I can investigate alerts'
      );
    });
  });

  it('renders Security capability messages for security spaces', async () => {
    mockGetActiveSpace.mockResolvedValue({ id: 'security-space', solution: 'security' });

    render(<NewConversationPrompt />, { wrapper });

    await waitFor(() => {
      expect(screen.getByTestId('agentBuilderWelcomeTypedText')).toHaveTextContent(
        'I can triage security alerts'
      );
    });
  });

  it('renders Elasticsearch capability messages for es spaces', async () => {
    mockGetActiveSpace.mockResolvedValue({ id: 'es-space', solution: 'es' });

    render(<NewConversationPrompt />, { wrapper });

    await waitFor(() => {
      expect(screen.getByTestId('agentBuilderWelcomeTypedText')).toHaveTextContent(
        'I can run ES|QL queries'
      );
    });
  });

  it('renders a custom greeting without the typewriter when provided', async () => {
    mockedUseConversationContext.mockReturnValue({
      isEmbeddedContext: true,
      greetingMessage: 'What do you want to automate?',
      conversationActions: {} as never,
    });

    render(<NewConversationPrompt />, { wrapper });

    expect(
      screen.getByRole('heading', { name: 'What do you want to automate?' })
    ).toBeInTheDocument();
    expect(screen.queryByTestId('agentBuilderWelcomeTypedText')).not.toBeInTheDocument();

    await waitFor(() => expect(mockGetActiveSpace).toHaveBeenCalled());
  });

  it('wraps and centers typed capability messages when the greeting no longer fits on one line', async () => {
    mockedUseNowrapFitsContainer.mockReturnValue(false);

    render(<NewConversationPrompt />, { wrapper });

    await waitFor(() => {
      expect(screen.getByTestId('agentBuilderWelcomeTypedText')).toHaveAttribute(
        'data-wrap-and-center',
        'true'
      );
    });
  });
});
