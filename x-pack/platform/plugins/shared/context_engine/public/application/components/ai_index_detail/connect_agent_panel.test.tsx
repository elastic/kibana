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
import { ConnectAgentPanel } from './connect_agent_panel';

const SAMPLE_PROMPT = '# Connect to my AI index\n\nUse these APIs...';

// The copy is remembered per AI index for the whole page, so each test uses its own index.
let testAiIndexCount = 0;
const nextAiIndexId = () => `ai-index-${++testAiIndexCount}`;

const renderWithProviders = (ui: React.ReactElement) =>
  render(
    <I18nProvider>
      <EuiProvider>{ui}</EuiProvider>
    </I18nProvider>
  );

describe('ConnectAgentPanel', () => {
  beforeAll(() => {
    document.execCommand = jest.fn(() => true);
  });

  it('renders the title and description', () => {
    const aiIndexId = nextAiIndexId();
    renderWithProviders(
      <ConnectAgentPanel aiIndexId={aiIndexId} prompt={SAMPLE_PROMPT} connection="off" />
    );

    expect(screen.getByText('Connect your coding agent')).toBeInTheDocument();
    expect(
      screen.getByText(/Paste this prompt into Claude Code, Cursor, Codex, or another coding agent/)
    ).toBeInTheDocument();
  });

  it('renders the prompt in the code block', () => {
    const aiIndexId = nextAiIndexId();
    renderWithProviders(
      <ConnectAgentPanel aiIndexId={aiIndexId} prompt={SAMPLE_PROMPT} connection="off" />
    );

    const codeBlock = screen.getByTestId('contextOnboardingPromptCodeBlock');
    expect(codeBlock.textContent ?? '').toBe(SAMPLE_PROMPT);
  });

  it('copies the prompt and shows EuiCopy feedback when the copy button is clicked', () => {
    const aiIndexId = nextAiIndexId();
    renderWithProviders(
      <ConnectAgentPanel aiIndexId={aiIndexId} prompt={SAMPLE_PROMPT} connection="off" />
    );

    fireEvent.click(screen.getByTestId('contextOnboardingCopyPromptButton'));

    expect(document.execCommand).toHaveBeenCalledWith('copy');
    expect(document.querySelector('[aria-live="assertive"]')).toHaveTextContent(
      'Prompt copied to clipboard'
    );
  });

  it('keeps the Copy prompt button and shows no waiting state with memory off', () => {
    const aiIndexId = nextAiIndexId();
    renderWithProviders(
      <ConnectAgentPanel aiIndexId={aiIndexId} prompt={SAMPLE_PROMPT} connection="off" />
    );

    fireEvent.click(screen.getByTestId('contextOnboardingCopyPromptButton'));

    expect(screen.getByTestId('contextOnboardingCopyPromptButton')).toHaveTextContent(
      'Copy prompt'
    );
    expect(screen.queryByTestId('contextOnboardingWaitingForAgent')).not.toBeInTheDocument();
  });

  it('explains the first conversation when it can track the agent', () => {
    const aiIndexId = nextAiIndexId();
    renderWithProviders(
      <ConnectAgentPanel aiIndexId={aiIndexId} prompt={SAMPLE_PROMPT} connection="not_connected" />
    );

    expect(
      screen.getByText(/sets up memory, and asks you to run a first conversation/)
    ).toBeInTheDocument();
  });

  it('waits for the agent after the copy, and offers to copy again', () => {
    const aiIndexId = nextAiIndexId();
    renderWithProviders(
      <ConnectAgentPanel aiIndexId={aiIndexId} prompt={SAMPLE_PROMPT} connection="not_connected" />
    );

    expect(screen.queryByTestId('contextOnboardingWaitingForAgent')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('contextOnboardingCopyPromptButton'));

    expect(screen.getByTestId('contextOnboardingWaitingForAgent')).toHaveTextContent(
      'Waiting for your agent to save its first memory'
    );
    expect(screen.getByTestId('contextOnboardingCopyPromptButton')).toHaveTextContent('Copy again');
  });

  it('shows the agent as connected instead of the prompt', () => {
    const aiIndexId = nextAiIndexId();
    const { rerender } = renderWithProviders(
      <ConnectAgentPanel aiIndexId={aiIndexId} prompt={SAMPLE_PROMPT} connection="not_connected" />
    );
    fireEvent.click(screen.getByTestId('contextOnboardingCopyPromptButton'));

    rerender(
      <I18nProvider>
        <EuiProvider>
          <ConnectAgentPanel aiIndexId={aiIndexId} prompt={SAMPLE_PROMPT} connection="connected" />
        </EuiProvider>
      </I18nProvider>
    );

    expect(screen.getByTestId('contextOnboardingAgentConnected')).toHaveTextContent(
      'Coding agent is connected'
    );
    expect(screen.getByTestId('contextOnboardingAgentConnected')).toHaveTextContent(
      'First memory saved.'
    );
    expect(screen.queryByTestId('contextOnboardingWaitingForAgent')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextOnboardingPromptCodeBlock')).not.toBeInTheDocument();
    expect(screen.queryByTestId('contextOnboardingCopyPromptButton')).not.toBeInTheDocument();
  });

  describe('screen reader announcement', () => {
    it('reads out the connection when it happens while the panel is open', async () => {
      const aiIndexId = nextAiIndexId();
      const { rerender } = renderWithProviders(
        <ConnectAgentPanel
          aiIndexId={aiIndexId}
          prompt={SAMPLE_PROMPT}
          connection="not_connected"
        />
      );

      rerender(
        <I18nProvider>
          <EuiProvider>
            <ConnectAgentPanel
              aiIndexId={aiIndexId}
              prompt={SAMPLE_PROMPT}
              connection="connected"
            />
          </EuiProvider>
        </I18nProvider>
      );

      // The callout's live announcer fills in its text after a short delay.
      await waitFor(() =>
        expect(screen.getByRole('status')).toHaveTextContent('Coding agent is connected')
      );
    });

    it('does not read out an agent that was connected before the visit', () => {
      const aiIndexId = nextAiIndexId();
      renderWithProviders(
        <ConnectAgentPanel aiIndexId={aiIndexId} prompt={SAMPLE_PROMPT} connection="connected" />
      );

      expect(screen.getByTestId('contextOnboardingAgentConnected')).toBeInTheDocument();
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    });
  });

  it('shows only the prompt and the copy button in the stacked layout', () => {
    const aiIndexId = nextAiIndexId();
    renderWithProviders(
      <ConnectAgentPanel
        aiIndexId={aiIndexId}
        prompt={SAMPLE_PROMPT}
        connection="not_connected"
        layout="stacked"
      />
    );

    expect(screen.queryByText('Connect your coding agent')).not.toBeInTheDocument();
    expect(screen.getByTestId('contextOnboardingPromptCodeBlock')).toBeInTheDocument();
    expect(screen.getByTestId('contextOnboardingCopyPromptButton')).toBeInTheDocument();
  });

  it('tracks the copy click with the EBT element it is given', () => {
    const aiIndexId = nextAiIndexId();
    renderWithProviders(
      <ConnectAgentPanel
        aiIndexId={aiIndexId}
        prompt={SAMPLE_PROMPT}
        connection="not_connected"
        ebtElement="contextEngine.aiIndexDetailPage.setupWizard"
      />
    );

    expect(screen.getByTestId('contextOnboardingCopyPromptButton')).toHaveAttribute(
      'data-ebt-element',
      'contextEngine.aiIndexDetailPage.setupWizard'
    );
  });

  it('moves keyboard focus to the connected message when the copy button goes away', () => {
    const aiIndexId = nextAiIndexId();
    const { rerender } = renderWithProviders(
      <ConnectAgentPanel aiIndexId={aiIndexId} prompt={SAMPLE_PROMPT} connection="not_connected" />
    );
    const copyButton = screen.getByTestId('contextOnboardingCopyPromptButton');
    copyButton.focus();
    fireEvent.click(copyButton);

    rerender(
      <I18nProvider>
        <EuiProvider>
          <ConnectAgentPanel aiIndexId={aiIndexId} prompt={SAMPLE_PROMPT} connection="connected" />
        </EuiProvider>
      </I18nProvider>
    );

    expect(document.activeElement).toContainElement(
      screen.getByTestId('contextOnboardingAgentConnected')
    );
  });

  it('does not move focus when the agent was connected before any copy', () => {
    const aiIndexId = nextAiIndexId();
    renderWithProviders(
      <ConnectAgentPanel aiIndexId={aiIndexId} prompt={SAMPLE_PROMPT} connection="connected" />
    );

    expect(document.activeElement).toBe(document.body);
  });

  it('keeps waiting after the panel is shown again, like after Skip and Back', () => {
    const aiIndexId = nextAiIndexId();
    const { unmount } = renderWithProviders(
      <ConnectAgentPanel aiIndexId={aiIndexId} prompt={SAMPLE_PROMPT} connection="not_connected" />
    );
    fireEvent.click(screen.getByTestId('contextOnboardingCopyPromptButton'));
    unmount();

    renderWithProviders(
      <ConnectAgentPanel aiIndexId={aiIndexId} prompt={SAMPLE_PROMPT} connection="not_connected" />
    );

    expect(screen.getByTestId('contextOnboardingWaitingForAgent')).toBeInTheDocument();
  });
});
