/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { createChatAgents } from './chat_agents_test_utils';
import { ConnectAgentPanel } from './connect_agent_panel';

const SAMPLE_PROMPT = '# Connect to my AI index\n\nUse these APIs...';
const OWN_AGENT_TEXT = /It connects the agent you are building to this AI index/;
const CODING_AGENT_TEXT =
  /Paste this prompt into Claude Code, Cursor, Codex or another coding agent/;

const withProviders = (ui: React.ReactElement) => (
  <I18nProvider>
    <EuiProvider>{ui}</EuiProvider>
  </I18nProvider>
);

const renderWithProviders = (ui: React.ReactElement) => render(withProviders(ui));

describe('ConnectAgentPanel', () => {
  beforeAll(() => {
    document.execCommand = jest.fn(() => true);
  });

  it('renders the title in the standalone panel', () => {
    renderWithProviders(<ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory={false} />);

    expect(screen.getByRole('heading', { name: 'Connect your agent' })).toBeInTheDocument();
  });

  it('renders both tabs with the own agent tab selected first', () => {
    renderWithProviders(<ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory={false} />);

    const ownAgentTab = screen.getByTestId('contextOnboardingAgentTab-ownAgent');
    const codingAgentTab = screen.getByTestId('contextOnboardingAgentTab-codingAgent');
    expect(ownAgentTab).toHaveTextContent('Your own agent');
    expect(codingAgentTab).toHaveTextContent('Coding agent');
    expect(ownAgentTab).toHaveAttribute('aria-selected', 'true');
    expect(codingAgentTab).toHaveAttribute('aria-selected', 'false');
  });

  it('describes the own agent tab without naming coding tools', () => {
    renderWithProviders(<ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory={false} />);

    expect(screen.getByText(OWN_AGENT_TEXT)).toBeInTheDocument();
    expect(screen.queryByText(/Claude Code/)).not.toBeInTheDocument();
  });

  it('renders the prompt in the code block', () => {
    renderWithProviders(<ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory={false} />);

    const codeBlock = screen.getByTestId('contextOnboardingPromptCodeBlock');
    expect(codeBlock.textContent ?? '').toBe(SAMPLE_PROMPT);
  });

  it('switches the description on tab click and keeps the prompt', () => {
    renderWithProviders(<ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory={false} />);

    fireEvent.click(screen.getByTestId('contextOnboardingAgentTab-codingAgent'));

    expect(screen.getByTestId('contextOnboardingAgentTab-codingAgent')).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByText(CODING_AGENT_TEXT)).toBeInTheDocument();
    expect(screen.queryByText(OWN_AGENT_TEXT)).not.toBeInTheDocument();
    expect(screen.getByTestId('contextOnboardingPromptCodeBlock').textContent ?? '').toBe(
      SAMPLE_PROMPT
    );
    expect(screen.getByTestId('contextOnboardingCopyPromptButton')).toBeInTheDocument();
  });

  it('copies the prompt and shows EuiCopy feedback when the copy button is clicked', () => {
    renderWithProviders(<ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory={false} />);

    fireEvent.click(screen.getByTestId('contextOnboardingCopyPromptButton'));

    expect(document.execCommand).toHaveBeenCalledWith('copy');
    expect(document.querySelector('[aria-live="assertive"]')).toHaveTextContent(
      'Prompt copied to clipboard'
    );
  });

  it('tracks tab clicks with the tab id', () => {
    renderWithProviders(<ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory={false} />);

    const codingAgentTab = screen.getByTestId('contextOnboardingAgentTab-codingAgent');
    expect(codingAgentTab).toHaveAttribute(
      'data-ebt-element',
      'contextEngine.aiIndexDetailPage.onboardingPanel'
    );
    expect(codingAgentTab).toHaveAttribute('data-ebt-action', 'select_agent_tab');
    expect(codingAgentTab).toHaveAttribute('data-ebt-detail', 'codingAgent');
    expect(screen.getByTestId('contextOnboardingAgentTab-ownAgent')).toHaveAttribute(
      'data-ebt-detail',
      'ownAgent'
    );
  });

  it('tracks the copy click with the selected tab', () => {
    renderWithProviders(<ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory={false} />);

    const copyButton = () => screen.getByTestId('contextOnboardingCopyPromptButton');
    expect(copyButton()).toHaveAttribute('data-ebt-action', 'copy_prompt');
    expect(copyButton()).toHaveAttribute('data-ebt-detail', 'ownAgent');

    fireEvent.click(screen.getByTestId('contextOnboardingAgentTab-codingAgent'));

    expect(copyButton()).toHaveAttribute('data-ebt-detail', 'codingAgent');
  });

  it('tracks tabs and the copy click with the EBT element it is given', () => {
    renderWithProviders(
      <ConnectAgentPanel
        prompt={SAMPLE_PROMPT}
        hasMemory={false}
        ebtElement="contextEngine.aiIndexDetailPage.setupWizard"
      />
    );

    expect(screen.getByTestId('contextOnboardingCopyPromptButton')).toHaveAttribute(
      'data-ebt-element',
      'contextEngine.aiIndexDetailPage.setupWizard'
    );
    expect(screen.getByTestId('contextOnboardingAgentTab-ownAgent')).toHaveAttribute(
      'data-ebt-element',
      'contextEngine.aiIndexDetailPage.setupWizard'
    );
  });

  it('shows no connected badge without a memory', () => {
    renderWithProviders(<ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory={false} />);

    expect(screen.queryByTestId('contextOnboardingAgentConnectedBadge')).not.toBeInTheDocument();
  });

  it('shows a connected badge, not the success message, with a memory and keeps the prompt', () => {
    renderWithProviders(<ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory />);

    expect(screen.getByTestId('contextOnboardingAgentConnectedBadge')).toHaveTextContent(
      'Connected'
    );
    expect(screen.queryByTestId('contextOnboardingMemoryReceived')).not.toBeInTheDocument();
    expect(screen.getByTestId('contextOnboardingAgentTabs')).toBeInTheDocument();
    expect(screen.getByTestId('contextOnboardingPromptCodeBlock')).toBeInTheDocument();
    expect(screen.getByTestId('contextOnboardingCopyPromptButton')).toBeInTheDocument();
  });

  it('links each tab to the content it shows', () => {
    renderWithProviders(<ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory={false} />);

    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveAccessibleName('Your own agent');
    for (const tab of screen.getAllByRole('tab')) {
      expect(tab).toHaveAttribute('aria-controls', panel.id);
    }

    fireEvent.click(screen.getByTestId('contextOnboardingAgentTab-codingAgent'));

    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('Coding agent');
  });

  describe('screen reader announcement', () => {
    it('reads out the connection when the memory arrives while the panel is open', async () => {
      const { rerender } = renderWithProviders(
        <ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory={false} />
      );

      rerender(withProviders(<ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory />));

      // The live announcer fills in its text after a short delay.
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent('Your agent is connected')
      );
    });

    it('does not read out a memory found when the check finishes loading', () => {
      const { rerender } = renderWithProviders(
        <ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory={undefined} />
      );
      expect(screen.queryByTestId('contextOnboardingAgentConnectedBadge')).not.toBeInTheDocument();

      rerender(withProviders(<ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory />));

      expect(screen.getByTestId('contextOnboardingAgentConnectedBadge')).toBeInTheDocument();
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });

    it('does not read out a memory that was there before the visit', () => {
      renderWithProviders(<ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory />);

      expect(screen.getByTestId('contextOnboardingAgentConnectedBadge')).toBeInTheDocument();
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });
  });

  describe('embedded', () => {
    it('shows no success message without a memory', () => {
      renderWithProviders(
        <ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory={false} variant="embedded" />
      );

      expect(screen.queryByTestId('contextOnboardingMemoryReceived')).not.toBeInTheDocument();
    });

    it('shows the success message, not the badge, with a memory', () => {
      renderWithProviders(
        <ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory variant="embedded" />
      );

      expect(screen.getByTestId('contextOnboardingMemoryReceived')).toHaveTextContent(
        'We received your first memory'
      );
      expect(screen.queryByTestId('contextOnboardingAgentConnectedBadge')).not.toBeInTheDocument();
    });

    it('keeps the success message on both tabs', () => {
      renderWithProviders(
        <ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory variant="embedded" />
      );

      fireEvent.click(screen.getByTestId('contextOnboardingAgentTab-codingAgent'));

      expect(screen.getByTestId('contextOnboardingMemoryReceived')).toBeInTheDocument();
    });

    it('reads out the memory when it arrives while the step is open', async () => {
      const { rerender } = renderWithProviders(
        <ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory={false} variant="embedded" />
      );

      rerender(
        withProviders(<ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory variant="embedded" />)
      );

      // The callout's live announcer fills in its text after a short delay.
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent('We received your first memory')
      );
    });
  });

  it('shows the tabs, the prompt and the copy button without a title when embedded', () => {
    renderWithProviders(
      <ConnectAgentPanel prompt={SAMPLE_PROMPT} hasMemory={false} variant="embedded" />
    );

    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    expect(screen.queryByText('Connect your agent')).not.toBeInTheDocument();
    expect(screen.getByTestId('contextOnboardingAgentTabs')).toBeInTheDocument();
    expect(screen.getByTestId('contextOnboardingPromptCodeBlock')).toBeInTheDocument();
    expect(screen.getByTestId('contextOnboardingCopyPromptButton')).toBeInTheDocument();
  });

  describe('Chat tab', () => {
    it('comes first and shows the agents field with Save', () => {
      renderWithProviders(
        <ConnectAgentPanel
          prompt={SAMPLE_PROMPT}
          hasMemory={false}
          chatAgents={createChatAgents()}
        />
      );

      const chatTab = screen.getByTestId('contextOnboardingAgentTab-chat');
      expect(chatTab).toHaveTextContent('Chat');
      expect(chatTab).toHaveAttribute('aria-selected', 'true');
      expect(
        screen.getByText('Let Agent Builder agents use this index in chat.')
      ).toBeInTheDocument();
      expect(screen.getByTestId('contextChatAgentsField')).toBeInTheDocument();
      expect(screen.getByTestId('contextChatAgentsSave')).toBeInTheDocument();
      expect(screen.queryByTestId('contextOnboardingPromptCodeBlock')).not.toBeInTheDocument();
    });

    it('is missing when Agent Builder is not available', () => {
      renderWithProviders(
        <ConnectAgentPanel
          prompt={SAMPLE_PROMPT}
          hasMemory={false}
          chatAgents={createChatAgents({ isAvailable: false })}
        />
      );

      expect(screen.queryByTestId('contextOnboardingAgentTab-chat')).not.toBeInTheDocument();
      expect(screen.getByTestId('contextOnboardingAgentTab-ownAgent')).toHaveAttribute(
        'aria-selected',
        'true'
      );
    });

    it('shows Connected once a chat agent has this AI index, before any memory', () => {
      renderWithProviders(
        <ConnectAgentPanel
          prompt={SAMPLE_PROMPT}
          hasMemory={false}
          chatAgents={createChatAgents({ hasConnectedAgent: true, selectedIds: ['support'] })}
        />
      );

      expect(screen.getByTestId('contextOnboardingAgentConnectedBadge')).toBeInTheDocument();
    });

    it('reads out the connection when an agent is saved while the panel is open', async () => {
      const { rerender } = renderWithProviders(
        <ConnectAgentPanel
          prompt={SAMPLE_PROMPT}
          hasMemory={false}
          chatAgents={createChatAgents()}
        />
      );

      rerender(
        withProviders(
          <ConnectAgentPanel
            prompt={SAMPLE_PROMPT}
            hasMemory={false}
            chatAgents={createChatAgents({ hasConnectedAgent: true })}
          />
        )
      );

      // The live announcer fills in its text after a short delay.
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent('Your agent is connected')
      );
    });
  });
});
