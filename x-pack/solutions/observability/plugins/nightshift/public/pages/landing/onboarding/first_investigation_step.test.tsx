/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { OnboardingSuggestionsExecution } from '@kbn/nightshift-investigations-plugin/common';
import { OnboardingFirstInvestigationStep } from './first_investigation_step';

const mockStartInvestigation = jest.fn();
const mockRetry = jest.fn();

jest.mock('../../../data/investigations/use_start_investigation', () => ({
  useStartInvestigation: () => ({ startInvestigation: mockStartInvestigation, isStarting: false }),
}));
jest.mock('./use_onboarding', () => ({
  useStartOnboardingSuggestions: () => ({ start: mockRetry, isLoading: false }),
}));

const suggestion = (title: string, index: number) => ({
  title,
  prompt: `Prompt ${index}`,
  rationale: `Rationale ${index}`,
  source: 'alert' as const,
});

const renderStep = (execution: OnboardingSuggestionsExecution) =>
  render(<Step execution={execution} />);

const Step = ({ execution }: { execution: OnboardingSuggestionsExecution }) => (
  <I18nProvider>
    <OnboardingFirstInvestigationStep
      execution={execution}
      heading={<h2>Section heading</h2>}
      paddingSize="xl"
      onInvestigationStarted={jest.fn()}
    />
  </I18nProvider>
);

describe('OnboardingFirstInvestigationStep', () => {
  beforeEach(() => jest.clearAllMocks());

  it('while the run is on, shows what it does in the suggestions slot, and no sources', () => {
    renderStep({ execution_id: 'e1', status: 'running' });

    const analyzing = screen.getByTestId('nightshiftOnboardingAnalyzing');
    expect(analyzing).toHaveTextContent('Gathering and triaging signals that can be investigated');
    expect(analyzing).toHaveTextContent('This usually takes 2 to 5 minutes');
    expect(screen.queryByTestId('nightshiftOnboardingSuggestions')).not.toBeInTheDocument();
    expect(screen.queryByText('Connect other sources')).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId('nightshiftOnboardingCustomPrompt'), {
      target: { value: ' Why is checkout slow? ' },
    });
    fireEvent.click(screen.getByTestId('nightshiftOnboardingInvestigateButton'));
    expect(mockStartInvestigation).toHaveBeenCalledWith('Why is checkout slow?', undefined);
  });

  describe('while the run is on', () => {
    it('shows the latest thing the agent does in a live region mounted from the start', () => {
      const { rerender } = renderStep({ execution_id: 'e1', status: 'running' });
      const title = screen.getByTestId('nightshiftOnboardingAnalyzingTitle');
      expect(title).toHaveAttribute('role', 'status');
      expect(title).toHaveAttribute('aria-live', 'polite');

      rerender(
        <Step
          execution={{
            execution_id: 'e1',
            status: 'running',
            progress: [
              { tool_call_id: 'c1', tool_id: 'bash', intent: 'Listing the data streams' },
              { tool_call_id: 'c2', tool_id: 'bash', intent: 'Checking active alerts' },
            ],
          }}
        />
      );

      expect(screen.getByTestId('nightshiftOnboardingAnalyzingTitle')).toBe(title);
      expect(title).toHaveTextContent('Checking active alerts');
    });

    it('names the tool when the latest call has no intent', () => {
      renderStep({
        execution_id: 'e1',
        status: 'running',
        progress: [{ tool_call_id: 'c1', tool_id: 'platform.core.search' }],
      });

      expect(screen.getByTestId('nightshiftOnboardingAnalyzingTitle')).toHaveTextContent(
        'Running platform.core.search'
      );
    });

    it('shows three skeleton suggestions above the divider and question form', () => {
      renderStep({ execution_id: 'e1', status: 'running' });

      const skeleton = screen.getByTestId('nightshiftOnboardingSuggestionsSkeleton');
      expect(within(skeleton).getByTestId('nightshiftOnboardingAnalyzing')).toBeInTheDocument();
      expect(
        within(skeleton).getAllByTestId('nightshiftOnboardingSuggestionSkeletonRow')
      ).toHaveLength(3);
      const divider = screen.getByRole('separator');
      const compose = screen.getByTestId('nightshiftOnboardingCompose');
      expect(skeleton.compareDocumentPosition(divider)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(divider.compareDocumentPosition(compose)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('keeps the typed question in place when the suggestions arrive', () => {
      const { rerender } = renderStep({ execution_id: 'e1', status: 'running' });
      const textArea = screen.getByTestId('nightshiftOnboardingCustomPrompt');
      fireEvent.change(textArea, { target: { value: 'Why is checkout slow?' } });
      textArea.focus();

      rerender(
        <Step
          execution={{ execution_id: 'e1', status: 'succeeded', suggestions: [suggestion('S', 0)] }}
        />
      );

      expect(screen.getByTestId('nightshiftOnboardingSuggestions')).toBeInTheDocument();
      expect(screen.getByText('Section heading')).toBeInTheDocument();
      expect(
        screen.queryByTestId('nightshiftOnboardingSuggestionsSkeleton')
      ).not.toBeInTheDocument();
      expect(screen.queryByTestId('nightshiftOnboardingAnalyzing')).not.toBeInTheDocument();
      expect(screen.getByTestId('nightshiftOnboardingCustomPrompt')).toBe(textArea);
      expect(textArea).toHaveValue('Why is checkout slow?');
      expect(textArea).toHaveFocus();
    });
  });

  it('keeps Investigate enabled when empty: it focuses the question with a hint, and starts nothing', () => {
    renderStep({ execution_id: 'e1', status: 'running' });

    const investigate = screen.getByTestId('nightshiftOnboardingInvestigateButton');
    expect(investigate).toBeEnabled();
    expect(screen.queryByTestId('nightshiftOnboardingComposeHint')).not.toBeInTheDocument();

    fireEvent.click(investigate);

    expect(screen.getByTestId('nightshiftOnboardingCustomPrompt')).toHaveFocus();
    expect(screen.getByTestId('nightshiftOnboardingComposeHint')).toHaveTextContent(
      'Enter a question or select an example.'
    );
    expect(mockStartInvestigation).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId('nightshiftOnboardingCustomPrompt'), {
      target: { value: 'Why?' },
    });
    expect(screen.queryByTestId('nightshiftOnboardingComposeHint')).not.toBeInTheDocument();
  });

  it('fills and focuses the question from an example, which then investigates', () => {
    renderStep({ execution_id: 'e1', status: 'running' });

    const examples = screen.getAllByTestId('nightshiftOnboardingExample');
    expect(examples).toHaveLength(3);
    fireEvent.click(examples[0]);

    const textArea = screen.getByTestId('nightshiftOnboardingCustomPrompt');
    expect(textArea).toHaveAttribute(
      'placeholder',
      'Ask a question. Provide additional information about your system for better results.'
    );
    expect(textArea).toHaveValue("What's the overall health of my services?");
    expect(textArea).toHaveFocus();

    fireEvent.click(screen.getByTestId('nightshiftOnboardingInvestigateButton'));
    expect(mockStartInvestigation).toHaveBeenCalledWith(
      "What's the overall health of my services?",
      undefined
    );
  });

  it('lists the suggestions with an Investigate each, five at a time', () => {
    renderStep({
      execution_id: 'e1',
      status: 'succeeded',
      suggestions: Array.from({ length: 7 }, (_, i) => suggestion(`Suggestion ${i}`, i)),
    });

    expect(screen.getAllByTestId('nightshiftOnboardingSuggestion')).toHaveLength(5);
    const first = screen.getAllByTestId('nightshiftOnboardingSuggestion')[0];
    expect(first).toHaveTextContent('Alert');
    expect(first).toHaveTextContent('Suggestion 0');
    expect(first).toHaveTextContent('Rationale 0');

    fireEvent.click(within(first).getByTestId('nightshiftOnboardingSuggestionInvestigateButton'));
    expect(mockStartInvestigation).toHaveBeenCalledWith('Prompt 0', 'Suggestion 0');

    const showMore = screen.getByTestId('nightshiftOnboardingSuggestionsShowMore');
    expect(showMore).toHaveTextContent('Show 2 more of 2');
    fireEvent.click(showMore);
    expect(screen.getAllByTestId('nightshiftOnboardingSuggestion')).toHaveLength(7);
    expect(screen.queryByTestId('nightshiftOnboardingSuggestionsShowMore')).not.toBeInTheDocument();
  });

  it('investigates a custom question from the compose card', () => {
    renderStep({ execution_id: 'e1', status: 'succeeded', suggestions: [suggestion('S', 0)] });

    expect(screen.getByRole('region', { name: 'Investigate something else' })).toContainElement(
      screen.getByTestId('nightshiftOnboardingCompose')
    );
    const investigate = screen.getByTestId('nightshiftOnboardingInvestigateButton');

    fireEvent.change(screen.getByTestId('nightshiftOnboardingCustomPrompt'), {
      target: { value: ' Why is checkout slow? ' },
    });
    expect(investigate).toBeEnabled();
    fireEvent.click(investigate);

    expect(mockStartInvestigation).toHaveBeenCalledWith('Why is checkout slow?', undefined);
  });

  it.each<[string, OnboardingSuggestionsExecution]>([
    ['the run failed', { execution_id: 'e1', status: 'failed', error: 'boom' }],
    ['the run found nothing', { execution_id: 'e1', status: 'succeeded', suggestions: [] }],
  ])(
    'shows an empty state with a retry, and no section heading, suggestions or warning, when %s',
    (_, run) => {
      renderStep(run);

      expect(screen.getByTestId('nightshiftOnboardingSuggestionsEmpty')).toHaveTextContent(
        'No investigation suggestions found'
      );
      expect(screen.queryByText('Section heading')).not.toBeInTheDocument();
      expect(screen.queryByTestId('nightshiftOnboardingSuggestions')).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByTestId('nightshiftOnboardingCompose')).toBeInTheDocument();
      expect(screen.getByTestId('nightshiftOnboardingInvestigateButton')).toBeEnabled();

      fireEvent.click(screen.getByTestId('nightshiftOnboardingRetryButton'));
      expect(mockRetry).toHaveBeenCalled();
    }
  );
});
