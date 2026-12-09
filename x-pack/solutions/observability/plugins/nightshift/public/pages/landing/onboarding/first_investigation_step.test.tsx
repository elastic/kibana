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
import {
  AutomationStepCandidates,
  OnboardingFirstInvestigationStep,
} from './first_investigation_step';

const mockStartInvestigation = jest.fn();
const mockRegenerate = jest.fn();
const mockRefetch = jest.fn();
let mockIsRegenerating = false;

jest.mock('../../../data/investigations/use_start_investigation', () => ({
  useStartInvestigation: () => ({ startInvestigation: mockStartInvestigation, isStarting: false }),
}));
jest.mock('./use_onboarding', () => ({
  useOnboarding: () => ({ refetch: mockRefetch }),
  useStartOnboardingSuggestions: () => ({
    start: jest.fn(),
    regenerate: mockRegenerate,
    isLoading: mockIsRegenerating,
  }),
}));
jest.mock('../../../components/entities/sandbox_connector/connect_sources_grid', () => ({
  ...jest.requireActual('../../../components/entities/sandbox_connector/connect_sources_grid'),
  ConnectSourcesGrid: ({ filter }: { filter: (id: string) => boolean }) => (
    <div data-test-subj={`grid-${filter.name}`} />
  ),
}));

const suggestion = (title: string, index: number) => ({
  title,
  prompt: `Prompt ${index}`,
  rationale: `Rationale ${index}`,
  source: 'alert' as const,
});

const renderStep = (execution: OnboardingSuggestionsExecution) => {
  const ui = (value: OnboardingSuggestionsExecution) => (
    <I18nProvider>
      <OnboardingFirstInvestigationStep
        execution={value}
        onInvestigationStarted={jest.fn()}
        investigationsHref="/app/nightshift"
      />
    </I18nProvider>
  );
  const result = render(ui(execution));
  return {
    ...result,
    rerenderWith: (value: OnboardingSuggestionsExecution) => result.rerender(ui(value)),
  };
};

const fresh = () => new Date().toISOString();

describe('OnboardingFirstInvestigationStep', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsRegenerating = false;
  });

  it('while the run is on, shows the analyzing banner and the additional knowledge sources', () => {
    renderStep({ execution_id: 'e1', status: 'running' });

    expect(screen.getByTestId('nightshiftOnboardingAnalyzing')).toHaveTextContent(
      'Gathering and triaging signals that can be investigated'
    );
    expect(screen.getByTestId('grid-isAdditionalType')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftOnboardingSuggestions')).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId('nightshiftOnboardingCustomPrompt'), {
      target: { value: ' Why is checkout slow? ' },
    });
    fireEvent.click(screen.getByTestId('nightshiftOnboardingInvestigateButton'));
    expect(mockStartInvestigation).toHaveBeenCalledWith('Why is checkout slow?', undefined);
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

    const compose = screen.getByTestId('nightshiftOnboardingCompose');
    expect(compose).toHaveTextContent('Ask your own question');
    const investigate = screen.getByTestId('nightshiftOnboardingInvestigateButton');
    expect(investigate).toBeDisabled();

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
  ])('shows a calm empty state with a link to investigations when %s', (_, run) => {
    renderStep(run);

    const empty = screen.getByTestId('nightshiftOnboardingSuggestionsEmpty');
    expect(empty).toHaveTextContent(
      'Nothing new to investigate right now. Nightshift keeps watching.'
    );
    expect(empty).not.toHaveTextContent('Nothing found yet');
    expect(screen.queryByTestId('nightshiftOnboardingSuggestions')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(within(empty).getByTestId('nightshiftOnboardingSeeAllInvestigations')).toHaveAttribute(
      'href',
      '/app/nightshift'
    );
  });

  describe('refreshing the candidates', () => {
    const succeeded = (finishedAt = fresh()): OnboardingSuggestionsExecution => ({
      execution_id: 'e1',
      status: 'succeeded',
      finished_at: finishedAt,
      suggestions: [suggestion('Old one', 0), suggestion('Old two', 1)],
    });

    it('refetches on landing, without regenerating, when the list is recent', () => {
      renderStep(succeeded());

      expect(mockRefetch).toHaveBeenCalledTimes(1);
      expect(mockRegenerate).not.toHaveBeenCalled();
      expect(screen.getAllByTestId('nightshiftOnboardingSuggestion')).toHaveLength(2);
      expect(screen.getByTestId('nightshiftOnboardingSeeAllInvestigations')).toBeInTheDocument();
    });

    it.each([
      ['empty', { execution_id: 'e1', status: 'succeeded' as const, suggestions: [] }],
      ['older than an hour', succeeded(new Date(Date.now() - 2 * 3600_000).toISOString())],
    ])('regenerates once on landing when the list is %s', (_, run) => {
      const { rerenderWith } = renderStep(run);
      rerenderWith({ ...run });

      expect(mockRegenerate).toHaveBeenCalledTimes(1);
      expect(mockRefetch).not.toHaveBeenCalled();
    });

    it('has a Check for new things button that regenerates once per click', () => {
      renderStep(succeeded());
      const button = screen.getByTestId('nightshiftOnboardingCheckForNewButton');
      expect(button).toHaveTextContent('Check for new things to investigate');

      fireEvent.click(button);
      expect(mockRegenerate).toHaveBeenCalledTimes(1);
    });

    it('shows Checking… and dims the kept list while a request is in flight', () => {
      mockIsRegenerating = true;
      renderStep(succeeded());

      const button = screen.getByTestId('nightshiftOnboardingCheckForNewButton');
      expect(button).toBeDisabled();
      expect(button).toHaveTextContent('Checking…');
      expect(screen.getByTestId('nightshiftOnboardingCandidatesLoading')).toBeInTheDocument();
      expect(screen.getAllByTestId('nightshiftOnboardingSuggestion')).toHaveLength(2);
    });

    it('keeps the list while the new run is going, then replaces it with the results', () => {
      const { rerenderWith } = renderStep(succeeded());

      rerenderWith({ execution_id: 'e2', status: 'running' });
      expect(screen.queryByTestId('nightshiftOnboardingAnalyzing')).not.toBeInTheDocument();
      expect(screen.getByTestId('nightshiftOnboardingCheckForNewButton')).toBeDisabled();
      expect(screen.getAllByTestId('nightshiftOnboardingSuggestion')).toHaveLength(2);

      rerenderWith({
        execution_id: 'e2',
        status: 'succeeded',
        finished_at: fresh(),
        suggestions: [suggestion('Brand new', 5)],
      });
      const rows = screen.getAllByTestId('nightshiftOnboardingSuggestion');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toHaveTextContent('Brand new');
      expect(screen.getByTestId('nightshiftOnboardingCheckForNewButton')).toBeEnabled();
      expect(mockRegenerate).not.toHaveBeenCalled();
    });
  });

  describe('AutomationStepCandidates while an investigation runs', () => {
    const execution: OnboardingSuggestionsExecution = {
      execution_id: 'e1',
      status: 'succeeded',
      suggestions: [suggestion('Suggestion 0', 0), suggestion('Suggestion 1', 1)],
    };
    const renderCandidates = (isInvestigationRunning: boolean) =>
      render(
        <I18nProvider>
          <AutomationStepCandidates
            execution={execution}
            isInvestigationRunning={isInvestigationRunning}
            onInvestigationStarted={jest.fn()}
          />
        </I18nProvider>
      );

    it('folds the suggestions away and brings them back on request', () => {
      renderCandidates(true);

      expect(screen.queryByTestId('nightshiftOnboardingCandidates')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('nightshiftOnboardingShowSuggestions'));
      expect(screen.getAllByTestId('nightshiftOnboardingSuggestion')).toHaveLength(2);
    });

    it('lists the suggestions when nothing is running', () => {
      renderCandidates(false);

      expect(screen.getAllByTestId('nightshiftOnboardingSuggestion')).toHaveLength(2);
      expect(screen.queryByTestId('nightshiftOnboardingShowSuggestions')).not.toBeInTheDocument();
    });
  });
});
