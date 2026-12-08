/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { FilterList, orderRows, readCollapsed, type FilterSection } from './filter_list';
import { StatsRow } from './stats_row';
import { levelPercentages } from './confidence';
import { useIsNarrower } from './tab';

const wrap = (ui: React.ReactElement) =>
  render(
    <EuiProvider>
      <I18nProvider>{ui}</I18nProvider>
    </EuiProvider>
  );

const options = [
  { value: 'a', label: 'Alpha', count: 3 },
  { value: 'b', label: 'Bravo', count: 9 },
  { value: 'c', label: 'Charlie', count: 0 },
  { value: 'd', label: 'Delta', count: 1 },
  { value: 'e', label: 'Echo', count: 5 },
  { value: 'f', label: 'Foxtrot', count: 2 },
  { value: 'g', label: 'Golf', count: 7 },
];

const section = (overrides: Partial<FilterSection> = {}): FilterSection => ({
  id: 'team',
  title: 'Team',
  options,
  selected: [],
  onToggle: jest.fn(),
  onClear: jest.fn(),
  ...overrides,
});

describe('orderRows', () => {
  it('pins selected rows, sorts by count, puts empty ones last, and shows the top five', () => {
    const { rows, hidden } = orderRows(options, ['c'], false);
    expect(rows.map((row) => row.value)).toEqual(['c', 'b', 'g', 'e', 'a']);
    expect(hidden).toBe(2);
    expect(
      orderRows(options, [], true)
        .rows.map((row) => row.value)
        .at(-1)
    ).toBe('c');
  });
});

describe('FilterList', () => {
  beforeEach(() => window.localStorage.clear());

  it('shows faceted counts, dims empty rows, expands "+N more" and toggles a value', () => {
    const onToggle = jest.fn();
    wrap(<FilterList sections={[section({ onToggle })]} onClearAll={jest.fn()} />);

    const list = screen.getByTestId('nightshiftKnowledgeFilterSection-team');
    expect(within(list).getAllByRole('checkbox')).toHaveLength(5);
    expect(screen.getByTestId('nightshiftKnowledgeFilterRow-team-b')).toHaveTextContent('9');

    fireEvent.click(screen.getByTestId('nightshiftKnowledgeFilterMore-team'));
    expect(within(list).getAllByRole('checkbox')).toHaveLength(7);
    expect(screen.getByTestId('nightshiftKnowledgeFilterRow-team-c').className).toMatch(/css-/);

    fireEvent.click(
      within(screen.getByTestId('nightshiftKnowledgeFilterRow-team-e')).getByRole('checkbox')
    );
    expect(onToggle).toHaveBeenCalledWith('e');
  });

  it('counts active filters, clears a section and everything', () => {
    const onClear = jest.fn();
    const onClearAll = jest.fn();
    wrap(
      <FilterList sections={[section({ selected: ['a', 'b'], onClear })]} onClearAll={onClearAll} />
    );
    expect(screen.getByTestId('nightshiftKnowledgeFilterActive')).toHaveTextContent('2');
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeFilterClear-team'));
    expect(onClear).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeFilterClearAll'));
    expect(onClearAll).toHaveBeenCalled();
  });

  it('finds across sections and remembers collapsed sections', () => {
    wrap(
      <FilterList
        sections={[
          section(),
          section({
            id: 'type',
            title: 'Type',
            options: [{ value: 'runbook', label: 'Runbooks', count: 4 }],
          }),
        ]}
        onClearAll={jest.fn()}
      />
    );
    fireEvent.change(screen.getByTestId('nightshiftKnowledgeFilterFind'), {
      target: { value: 'run' },
    });
    expect(screen.queryByTestId('nightshiftKnowledgeFilterSection-team')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftKnowledgeFilterRow-type-runbook')).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('nightshiftKnowledgeFilterFind'), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeFilterToggle-team'));
    expect(screen.queryByTestId('nightshiftKnowledgeFilterRow-team-b')).not.toBeInTheDocument();
    expect(readCollapsed()).toEqual(['team']);
  });
});

describe('StatsRow', () => {
  const stats = {
    entries: 235,
    levels: { high: 9, medium: 8, low: 4 },
  };

  it('has only the entry count and the confidence breakdown; the tabs carry the other counts', () => {
    wrap(<StatsRow stats={stats} />);
    expect(screen.getByTestId('nightshiftKnowledgeStat-entries')).toHaveTextContent('235');
    expect(screen.getByTestId('nightshiftKnowledgeStat-confidence')).toBeInTheDocument();
    for (const removed of ['review', 'new', 'gaps', 'high']) {
      expect(screen.queryByTestId(`nightshiftKnowledgeStat-${removed}`)).not.toBeInTheDocument();
    }
  });

  it('shows each level with its count and percentage, and toggles the filter from bar or legend', () => {
    const onToggleLevel = jest.fn();
    wrap(
      <StatsRow
        stats={stats}
        selectedLevels={['medium']}

        onToggleLevel={onToggleLevel}
      />
    );
    const legend = screen.getByTestId('nightshiftKnowledgeConfidenceLegend-high');
    expect(legend).toHaveTextContent('High');
    expect(legend).toHaveTextContent('9');
    expect(legend).toHaveTextContent('(43%)');
    expect(screen.getByTestId('nightshiftKnowledgeConfidenceLegend-medium')).toHaveTextContent(
      '(38%)'
    );
    expect(screen.getByTestId('nightshiftKnowledgeConfidenceLegend-low')).toHaveTextContent(
      '(19%)'
    );
    expect(screen.getByTestId('nightshiftKnowledgeConfidenceSegment-medium')).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    fireEvent.click(screen.getByTestId('nightshiftKnowledgeConfidenceSegment-low'));
    expect(onToggleLevel).toHaveBeenLastCalledWith('low');
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeConfidenceLegend-high'));
    expect(onToggleLevel).toHaveBeenLastCalledWith('high');
  });

  it('never shows NaN or a broken bar when there are no results', () => {
    wrap(<StatsRow stats={{ entries: 0, levels: { high: 0, medium: 0, low: 0 } }} />);
    const group = screen.getByTestId('nightshiftKnowledgeStat-confidence');
    expect(group).not.toHaveTextContent('NaN');
    expect(group).toHaveTextContent('(0%)');
    expect(screen.getAllByRole('button', { name: /: 0$/ })).toHaveLength(3);
  });

  it('labels the bar "Confidence" with an info tip that explains the levels', () => {
    wrap(<StatsRow stats={stats} />);
    expect(screen.getByTestId('nightshiftKnowledgeConfidenceTitle')).toHaveTextContent(
      'Confidence'
    );
    expect(screen.getByTestId('nightshiftKnowledgeStat-entries')).toHaveTextContent('Entries');
    expect(screen.getByTestId('nightshiftKnowledgeConfidenceInfoIcon')).toBeInTheDocument();
  });

  it('keeps counts, and the Confidence and Entries labels, but shortens the legend when narrow', () => {
    const original = window.ResizeObserver;
    class FakeObserver {
      constructor(private callback: ResizeObserverCallback) {}
      observe() {
        this.callback([{ contentRect: { width: 700 } } as ResizeObserverEntry], this as never);
      }
      disconnect() {}
      unobserve() {}
    }
    window.ResizeObserver = FakeObserver as never;
    wrap(<StatsRow stats={stats} />);
    const legend = screen.getByTestId('nightshiftKnowledgeConfidenceLegend-high');
    expect(legend).toHaveTextContent('9');
    expect(legend).not.toHaveTextContent('%');
    expect(legend).not.toHaveTextContent('High');
    expect(screen.getByTestId('nightshiftKnowledgeStat-entries')).toHaveTextContent('235');
    expect(screen.getByTestId('nightshiftKnowledgeStat-entries')).toHaveTextContent('Entries');
    expect(screen.getByTestId('nightshiftKnowledgeConfidenceTitle')).toHaveTextContent(
      'Confidence'
    );
    window.ResizeObserver = original;
  });
});

describe('levelPercentages', () => {
  it('adds up to 100 however the rounding falls', () => {
    for (const levels of [
      { high: 1, medium: 1, low: 1 },
      { high: 9, medium: 8, low: 4 },
      { high: 2, medium: 2, low: 3 },
      { high: 1, medium: 0, low: 6 },
      { high: 5, medium: 0, low: 0 },
    ]) {
      const p = levelPercentages(levels);
      expect(p.high + p.medium + p.low).toBe(100);
    }
    expect(levelPercentages({ high: 1, medium: 1, low: 1 })).toEqual({
      high: 34,
      medium: 33,
      low: 33,
    });
  });

  it('is all zeros with nothing to share, and gives an empty level nothing', () => {
    expect(levelPercentages({ high: 0, medium: 0, low: 0 })).toEqual({
      high: 0,
      medium: 0,
      low: 0,
    });
    expect(levelPercentages({ high: 3, medium: 0, low: 1 }).medium).toBe(0);
  });
});

describe('useIsNarrower', () => {
  it('follows the window width', () => {
    const { result } = renderHook(() => useIsNarrower(1280));
    act(() => {
      window.innerWidth = 1200;
      window.dispatchEvent(new Event('resize'));
    });
    expect(result.current).toBe(true);
    act(() => {
      window.innerWidth = 1600;
      window.dispatchEvent(new Event('resize'));
    });
    expect(result.current).toBe(false);
  });
});

describe('FilterList drill-down', () => {
  beforeEach(() => window.localStorage.clear());
  const sourceSection = (overrides: Partial<FilterSection> = {}): FilterSection => ({
    id: 'source',
    title: 'Source',
    options: [
      { value: 'rootly', label: 'rootly', count: 49 },
      { value: 'slack', label: 'Slack', count: 12 },
      { value: 'customer-0', label: 'customer-0', count: 0 },
    ],
    selected: ['rootly'],
    onToggle: jest.fn(),
    onClear: jest.fn(),
    match: { mode: 'any', onChange: jest.fn() },
    ...overrides,
  });

  it('shows the overlap counts with the results, dimming a value nothing on screen has', () => {
    wrap(<FilterList sections={[sourceSection()]} onClearAll={jest.fn()} />);
    expect(screen.getByTestId('nightshiftKnowledgeFilterRow-source-slack')).toHaveTextContent('12');
    expect(screen.getByTestId('nightshiftKnowledgeFilterRow-source-customer-0').className).toMatch(
      /css-/
    );
    expect(screen.getByTestId('nightshiftKnowledgeFilterCount-source-slack')).toHaveAttribute(
      'title',
      expect.stringContaining('12 of the current results')
    );
    // The selected one says the same, and is pinned to the top.
    const rows = screen.getAllByRole('checkbox').map((box) => box.id);
    expect(screen.getByTestId('nightshiftKnowledgeFilterCount-source-rootly')).toHaveAttribute(
      'title',
      '49 of the current results'
    );
    expect(rows).toHaveLength(3);
  });

  it('says how many entries match, out of how many there are', () => {
    wrap(
      <FilterList
        sections={[sourceSection()]}
        onClearAll={jest.fn()}
        summary={{ matching: 49, total: 182 }}
      />
    );
    expect(screen.getByTestId('nightshiftKnowledgeFilterSummary')).toHaveTextContent(
      '49 of 182 entries match'
    );
  });

  it('offers Any | All once two values are selected, and not for sections without it', () => {
    const onChange = jest.fn();
    const { rerender } = wrap(
      <FilterList
        sections={[sourceSection({ selected: ['rootly'], match: { mode: 'any', onChange } })]}
        onClearAll={jest.fn()}
      />
    );
    expect(screen.queryByTestId('nightshiftKnowledgeMatch-source-all')).not.toBeInTheDocument();
    rerender(
      <EuiProvider>
        <I18nProvider>
          <FilterList
            sections={[
              sourceSection({ selected: ['rootly', 'slack'], match: { mode: 'any', onChange } }),
            ]}
            onClearAll={jest.fn()}
          />
        </I18nProvider>
      </EuiProvider>
    );
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeMatch-source-all'));
    expect(onChange).toHaveBeenCalledWith('all');

    rerender(
      <EuiProvider>
        <I18nProvider>
          <FilterList
            sections={[
              sourceSection({ id: 'type', selected: ['rootly', 'slack'], match: undefined }),
            ]}
            onClearAll={jest.fn()}
          />
        </I18nProvider>
      </EuiProvider>
    );
    expect(screen.queryByTestId('nightshiftKnowledgeMatch-type-all')).not.toBeInTheDocument();
  });
});
