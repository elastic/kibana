/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiEmptyPrompt, EuiProvider } from '@elastic/eui';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';

import { errorAiHelpStrings } from './create_dataset_wizard_i18n';
import {
  PROTOTYPE_AI_EXPLANATION_DELAY_MS,
  useErrorAiHelp,
  type UseErrorAiHelpParams,
} from './prototype_error_ai_help';
import { PreviewErrorPrompt } from './preview_error_prompt';
import { PrototypeErrorPrompt } from './prototype_error_prompt';

const renderWithProviders = (ui: React.ReactElement) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <KibanaContextProvider services={{ docLinks: { links: {} } }}>{ui}</KibanaContextProvider>
      </I18nProvider>
    </EuiProvider>
  );

const HelpHarness = (params: UseErrorAiHelpParams) => {
  const { button, panel } = useErrorAiHelp(params);
  return <EuiEmptyPrompt body={panel} actions={button ?? undefined} />;
};

const renderHelp = (props: Partial<UseErrorAiHelpParams> = {}) =>
  renderWithProviders(
    <HelpHarness
      error={{ type: 'security_exception', reason: 'Access Denied', status: 403 }}
      errorId="access_denied"
      testSubjPrefix="aiHelp"
      {...props}
    />
  );

describe('PrototypeErrorAiHelp', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const click = async (testId: string) => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(screen.getByTestId(testId));
  };

  it('opens the canned explanation after a short loading state', async () => {
    renderHelp();

    expect(screen.getByText(errorAiHelpStrings.explainButton)).toBeInTheDocument();
    expect(screen.queryByTestId('aiHelpAiExplanation')).not.toBeInTheDocument();

    await click('aiHelpAiButton');

    // Like Discover, the button is swapped for the panel.
    expect(screen.queryByTestId('aiHelpAiButton')).not.toBeInTheDocument();
    expect(screen.getByTestId('aiHelpAiExplanation')).toHaveTextContent(errorAiHelpStrings.title);
    expect(screen.getByTestId('aiHelpAiLoading')).toBeInTheDocument();
    expect(screen.queryByTestId('aiHelpAiSummary')).not.toBeInTheDocument();

    act(() => {
      jest.advanceTimersByTime(PROTOTYPE_AI_EXPLANATION_DELAY_MS);
    });

    expect(screen.queryByTestId('aiHelpAiLoading')).not.toBeInTheDocument();
    expect(screen.getByTestId('aiHelpAiSummary')).toHaveTextContent(
      errorAiHelpStrings.accessDeniedSummary
    );
    expect(screen.getByTestId('aiHelpAiSuggestions').querySelectorAll('li')).toHaveLength(
      errorAiHelpStrings.accessDeniedSuggestions.length
    );
  });

  it('goes back to the button when dismissed', async () => {
    renderHelp();

    await click('aiHelpAiButton');
    act(() => {
      jest.advanceTimersByTime(PROTOTYPE_AI_EXPLANATION_DELAY_MS);
    });
    await click('aiHelpAiDismiss');

    expect(screen.getByTestId('aiHelpAiButton')).toBeInTheDocument();
    expect(screen.queryByTestId('aiHelpAiExplanation')).not.toBeInTheDocument();
  });

  it('explains a real error from its type and reason', async () => {
    renderHelp({
      errorId: undefined,
      error: { type: 'index_not_found_exception', reason: 'no such index [logs]\nsecond line' },
    });

    await click('aiHelpAiButton');
    act(() => {
      jest.advanceTimersByTime(PROTOTYPE_AI_EXPLANATION_DELAY_MS);
    });

    const summary = screen.getByTestId('aiHelpAiSummary');
    expect(summary).toHaveTextContent('index_not_found_exception');
    expect(summary).toHaveTextContent('no such index [logs]');
    expect(summary).not.toHaveTextContent('second line');
  });

  it('puts the button under the primary action and above the links', () => {
    renderWithProviders(
      <PrototypeErrorPrompt
        errorId="unreachable"
        onNavigate={jest.fn()}
        testSubjPrefix="simulatedError"
      />
    );

    const aiButton = screen.getByTestId('simulatedErrorAiButton');
    const primary = screen.getByTestId('simulatedErrorEditDataSource');
    expect(
      primary.compareDocumentPosition(aiButton) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(aiButton.closest('[data-test-subj="simulatedError-unreachable"]')).not.toBeNull();
    screen.queryAllByRole('link').forEach((link) => {
      expect(
        aiButton.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    });
  });

  it('shows the panel in the body of the simulated error prompt and brings the button back on dismiss', async () => {
    renderWithProviders(
      <PrototypeErrorPrompt
        errorId="unreachable"
        onNavigate={jest.fn()}
        testSubjPrefix="simulatedError"
      />
    );

    await click('simulatedErrorAiButton');
    expect(screen.queryByTestId('simulatedErrorAiButton')).not.toBeInTheDocument();
    expect(screen.getByTestId('simulatedErrorAiExplanation')).toBeInTheDocument();

    act(() => {
      jest.advanceTimersByTime(PROTOTYPE_AI_EXPLANATION_DELAY_MS);
    });
    await click('simulatedErrorAiDismiss');

    expect(screen.getByTestId('simulatedErrorAiButton')).toBeInTheDocument();
    expect(screen.queryByTestId('simulatedErrorAiExplanation')).not.toBeInTheDocument();
  });

  it('is offered by the simulated error prompt', async () => {
    renderWithProviders(
      <PrototypeErrorPrompt
        errorId="unreachable"
        onRetry={jest.fn()}
        onNavigate={jest.fn()}
        testSubjPrefix="simulatedError"
      />
    );

    await click('simulatedErrorAiButton');
    act(() => {
      jest.advanceTimersByTime(PROTOTYPE_AI_EXPLANATION_DELAY_MS);
    });

    expect(screen.getByTestId('simulatedErrorAiSummary')).toHaveTextContent(
      errorAiHelpStrings.unreachableSummary
    );
  });

  it('is offered by the preview error prompt', async () => {
    renderWithProviders(
      <PreviewErrorPrompt error={new Error('boom')} dataTestSubj="previewError" />
    );

    await click('previewErrorAiButton');
    act(() => {
      jest.advanceTimersByTime(PROTOTYPE_AI_EXPLANATION_DELAY_MS);
    });

    expect(screen.getByTestId('previewErrorAiSummary')).toHaveTextContent('boom');
  });
});
