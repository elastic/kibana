/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import {
  COLLAPSED_KEY,
  OverviewStrip,
  STRIP_HEIGHT,
  TILE_LIMIT,
  type StripTile,
} from './overview_strip';

const tile = (value: string, count: number, label = value): StripTile => ({
  value,
  label,
  breakdown: { count, high: count, medium: 0, low: 0 },
  top: ['First entry', 'Second entry'],
});

const tiles: StripTile[] = [
  { ...tile('runbook', 13, 'Runbooks'), breakdown: { count: 13, high: 8, medium: 0, low: 5 } },
  tile('alert', 11, 'Alerts'),
  tile('query', 0, 'Queries'),
];

const renderStrip = (props: Partial<React.ComponentProps<typeof OverviewStrip>> = {}) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <OverviewStrip
          dimension="type"
          dimensionLabel="Type"
          tiles={tiles}
          selected={[]}
          total={24}
          onToggle={jest.fn()}
          {...props}
        />
      </I18nProvider>
    </EuiProvider>
  );

beforeEach(() => window.localStorage.clear());

describe('OverviewStrip', () => {
  it('draws a tile per group with results, named after the grouping', () => {
    renderStrip();
    expect(screen.getByTestId('nightshiftKnowledgeOverviewBody')).toHaveAttribute(
      'data-dimension',
      'type'
    );
    expect(screen.getByTestId('nightshiftKnowledgeOverviewTile-runbook')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftKnowledgeOverviewTile-query')).not.toBeInTheDocument();
    expect(screen.getByText('Entries by type')).toBeInTheDocument();
  });

  it('follows the grouping it is given', () => {
    renderStrip({
      dimension: 'team',
      dimensionLabel: 'Team',
      tiles: [tile('sre', 5, 'SRE'), tile('cloud', 3, 'Cloud')],
    });
    expect(screen.getByTestId('nightshiftKnowledgeOverviewBody')).toHaveAttribute(
      'data-dimension',
      'team'
    );
    expect(screen.getByTestId('nightshiftKnowledgeOverviewTile-sre')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftKnowledgeOverviewTile-runbook')).not.toBeInTheDocument();
  });

  it('toggles the filter when a tile is clicked, and marks the active ones', () => {
    const onToggle = jest.fn();
    renderStrip({ selected: ['runbook'], onToggle });
    expect(screen.getByTestId('nightshiftKnowledgeOverviewTile-runbook')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByTestId('nightshiftKnowledgeOverviewTile-alert')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeOverviewTile-alert'));
    expect(onToggle).toHaveBeenCalledWith('alert');
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeOverviewTile-runbook'));
    expect(onToggle).toHaveBeenLastCalledWith('runbook');
  });

  it('has a fixed height, however many groups there are', () => {
    const many = Array.from({ length: 40 }, (_, position) => tile(`g${position}`, 40 - position));
    renderStrip({ tiles: many, total: 800 });
    const body = screen.getByTestId('nightshiftKnowledgeOverviewBody');
    expect(getComputedStyle(body).height).toBe(`${STRIP_HEIGHT}px`);
    expect(STRIP_HEIGHT).toBeLessThanOrEqual(200);
  });

  it('folds the rest into a "+N more" tile that lists them all', () => {
    const many = Array.from({ length: TILE_LIMIT + 6 }, (_, position) =>
      tile(`g${position}`, 100 - position)
    );
    renderStrip({ tiles: many, total: 1000 });
    const more = screen.getByLabelText(/more: /);
    expect(more).toHaveTextContent('+');
    fireEvent.click(more);
    expect(screen.getByTestId('nightshiftKnowledgeOverviewMorePanel')).toBeInTheDocument();
    expect(
      screen.getByTestId(`nightshiftKnowledgeOverviewMore-g${TILE_LIMIT + 5}`)
    ).toBeInTheDocument();
  });

  it('hides and shows the body, and remembers it', () => {
    const { unmount } = renderStrip();
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeOverviewToggle'));
    expect(screen.queryByTestId('nightshiftKnowledgeOverviewBody')).not.toBeInTheDocument();
    expect(window.localStorage.getItem(COLLAPSED_KEY)).toBe('1');
    unmount();

    renderStrip();
    expect(screen.queryByTestId('nightshiftKnowledgeOverviewBody')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeOverviewToggle'));
    expect(screen.getByTestId('nightshiftKnowledgeOverviewBody')).toBeInTheDocument();
    expect(window.localStorage.getItem(COLLAPSED_KEY)).toBe('0');
  });

  it('starts expanded, and still works when storage throws', () => {
    const spy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    renderStrip();
    expect(screen.getByTestId('nightshiftKnowledgeOverviewBody')).toBeInTheDocument();
    spy.mockRestore();
  });
});
