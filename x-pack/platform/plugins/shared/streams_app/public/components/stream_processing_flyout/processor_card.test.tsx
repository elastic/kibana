/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import type { UnitSignal } from '../../services/unit_pipeline';
import type { StepSummary } from '../../services/unit_preview/simulate_results';
import { ProcessorCard } from './processor_card';

const renderCard = (
  signals: UnitSignal[],
  result?: StepSummary,
  selection: Pick<React.ComponentProps<typeof ProcessorCard>, 'isSelected' | 'onSelect'> = {}
) =>
  render(
    <EuiProvider>
      <ProcessorCard
        step={{
          key: 'step-0',
          status: 'saved',
          processor: {
            id: 'add-fields-1',
            type: 'add_fields',
            supported_telemetry: signals,
            config: [
              {
                name: 'fields',
                value: [{ action: 'upsert', location: 'attributes', name: 'team', value: 'core' }],
              },
            ],
          },
        }}
        displayName="Add fields"
        diagnostics={[]}
        result={result}
        {...selection}
        editable
        isFirst
        isLast
        onEdit={jest.fn()}
        onDelete={jest.fn()}
        onDuplicate={jest.fn()}
        onMoveUp={jest.fn()}
        onMoveDown={jest.fn()}
      />
    </EuiProvider>
  );

describe('ProcessorCard', () => {
  it('shows a badge for each signal the processor applies to, worded as in routing', () => {
    renderCard(['logs', 'docs']);

    expect(screen.getByTestId('streamsProcessingFlyoutStepSummary').textContent).toBe(
      'upsert attributes.team = "core"'
    );
    expect(screen.getByTestId('streamsProcessingFlyoutStepSignal-logs').textContent).toBe('Logs');
    expect(screen.getByTestId('streamsProcessingFlyoutStepSignal-docs').textContent).toBe('Docs');
  });

  it('shows no signal badges for a processor that enables none', () => {
    renderCard([]);

    expect(screen.getByTestId('streamsProcessingFlyoutStepSummary')).toBeTruthy();
    expect(screen.queryByTestId(/^streamsProcessingFlyoutStepSignal-/)).toBeNull();
  });

  describe('selecting the processor whose output the preview shows', () => {
    it('offers no selection without a preview to show it in', () => {
      renderCard(['logs']);

      expect(screen.queryByTestId('streamsProcessingFlyoutStepViewOutput')).toBeNull();
    });

    it('selects with a button of its own, not with the title, which opens the editor', () => {
      const onSelect = jest.fn();
      renderCard(['logs'], undefined, { onSelect });

      const toggle = screen.getByTestId('streamsProcessingFlyoutStepViewOutput');
      expect(toggle.getAttribute('aria-pressed')).toBe('false');
      fireEvent.click(toggle);

      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it('says that it is selected', () => {
      renderCard(['logs'], undefined, { isSelected: true, onSelect: jest.fn() });

      const toggle = screen.getByTestId('streamsProcessingFlyoutStepViewOutput');
      expect(toggle.getAttribute('aria-pressed')).toBe('true');
      expect(toggle.getAttribute('aria-label')).toContain('as they leave this processor. Select');
    });
  });

  describe('with the result of the preview', () => {
    const result: StepSummary = {
      counts: {
        changed: 19,
        unchanged: 5,
        skipped: 4,
        dropped: 3,
        failed: 6,
        not_run: 2,
        too_large: 1,
      },
      total: 40,
      fields: ['log.attributes["team"]'],
      problems: [
        { message: 'ParseJSON(log.body): invalid character', count: 4, effect: 'continued' },
        { message: 'Int(log.attributes["ms"]): not a number', count: 2, effect: 'batch_dropped' },
      ],
    };

    it('shows no result before the preview has one, or for an answer without records', () => {
      renderCard(['logs']);
      expect(screen.queryByTestId('streamsProcessingFlyoutStepResult')).toBeNull();

      renderCard(['logs'], {
        counts: {
          changed: 0,
          unchanged: 0,
          skipped: 0,
          dropped: 0,
          failed: 0,
          not_run: 0,
          too_large: 0,
        },
        total: 0,
        fields: [],
        problems: [],
      });
      expect(screen.queryByTestId('streamsProcessingFlyoutStepResult')).toBeNull();
    });

    it('counts the records by what the processor did with them', () => {
      renderCard(['logs'], result);

      // A record the processor left as it was is not counted with those it changed.
      expect(screen.getByTestId('streamsProcessingFlyoutStepChanged').textContent).toBe(
        String(result.counts.changed)
      );
      expect(screen.getByTestId('streamsProcessingFlyoutStepUnchanged').textContent).toBe(
        String(result.counts.unchanged)
      );
      expect(screen.getByTestId('streamsProcessingFlyoutStepFailed').textContent).toBe('6');
      expect(screen.getByTestId('streamsProcessingFlyoutStepSkipped').textContent).toBe('4');
      expect(screen.getByTestId('streamsProcessingFlyoutStepDropped').textContent).toBe('3');
      expect(screen.getByTestId('streamsProcessingFlyoutStepNotRun').textContent).toBe('2');
      expect(screen.getByTestId('streamsProcessingFlyoutStepTooLarge').textContent).toBe('1');
    });

    it('leaves out a count of zero', () => {
      renderCard(['logs'], {
        ...result,
        counts: {
          changed: 40,
          unchanged: 0,
          skipped: 0,
          dropped: 0,
          failed: 0,
          not_run: 0,
          too_large: 0,
        },
        problems: [],
      });

      expect(screen.getByTestId('streamsProcessingFlyoutStepChanged').textContent).toBe('40');
      expect(screen.queryByTestId('streamsProcessingFlyoutStepUnchanged')).toBeNull();
      expect(screen.queryByTestId('streamsProcessingFlyoutStepTooLarge')).toBeNull();
      expect(screen.queryByTestId('streamsProcessingFlyoutStepFailed')).toBeNull();
      expect(screen.queryByTestId('streamsProcessingFlyoutStepProblem')).toBeNull();
      expect(screen.queryByTestId('streamsProcessingFlyoutStepProblemsToggle')).toBeNull();
    });

    it('shows the error most records hit, and the others on request', () => {
      renderCard(['logs'], result);

      const [first, ...others] = screen.getAllByTestId('streamsProcessingFlyoutStepProblem');
      expect(others).toHaveLength(0);
      expect(first.textContent).toContain('4 records failed, processing continued');
      expect(first.textContent).toContain('ParseJSON(log.body): invalid character');

      fireEvent.click(screen.getByTestId('streamsProcessingFlyoutStepProblemsToggle'));

      const all = screen.getAllByTestId('streamsProcessingFlyoutStepProblem');
      expect(all).toHaveLength(2);
      expect(all[1].textContent).toContain('2 records failed, the batch was dropped');
    });
  });
});
