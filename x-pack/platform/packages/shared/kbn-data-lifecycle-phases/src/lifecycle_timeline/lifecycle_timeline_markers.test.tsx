/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, renderHook, screen } from '@testing-library/react';
import type { EuiThemeComputed } from '@elastic/eui';
import { useGridColumnsTransitionCss } from './animations';
import { LifecycleTimelineTicks } from './lifecycle_timeline_ticks';
import { LifecycleTimelineTrack } from './lifecycle_timeline_track';
import type { LifecycleTimelineTrackItem } from './types';

const grid = { gridTemplateColumns: '1fr 50px' };

const items: LifecycleTimelineTrackItem[] = [
  {
    period: {
      id: 'hot',
      label: 'Hot',
      color: '#FF0000',
      ariaLabel: 'Hot phase',
      warning: 'Hot phase requires attention',
    },
    startLabel: '0d',
    endLabel: '30d',
    gridColumn: '1 / span 1',
  },
  {
    period: { id: 'delete', label: 'Delete phase', color: '#000000', isEndMarker: true },
    startLabel: '30d',
    endLabel: '∞',
    gridColumn: '2 / span 1',
  },
];

describe('LifecycleTimeline end marker and warning', () => {
  it('shows an icon instead of the name for the end marker', () => {
    render(<LifecycleTimelineTrack items={items} grid={grid} aria-label="Phases" />);

    expect(screen.getByTestId('lifecycleTimeline-period-delete-icon')).toBeInTheDocument();
    expect(screen.queryByTestId('lifecycleTimeline-period-delete-name')).not.toBeInTheDocument();
  });

  it('shows the warning icon and the aria label of the bar', () => {
    render(<LifecycleTimelineTrack items={items} grid={grid} aria-label="Phases" />);

    expect(screen.getByTestId('lifecycleTimeline-period-hot-warningIcon')).toBeInTheDocument();
    expect(screen.getByLabelText('Hot phase')).toBeInTheDocument();
  });

  it('leaves out the start label of a tick with an empty label', () => {
    render(
      <LifecycleTimelineTicks
        ticks={[{ id: 'a', label: '' }]}
        grid={{ gridTemplateColumns: '1fr' }}
        endLabel={{ label: '∞', isInfinite: true }}
      />
    );

    expect(screen.queryByTestId('lifecycleTimeline-tick-a')).not.toBeInTheDocument();
    expect(screen.getByText('∞')).toBeInTheDocument();
    expect(screen.getByText('∞').parentElement).toHaveStyle({ justifyContent: 'flex-end' });
  });

  it('lets a tick cell shrink to zero width, so its label does not open a collapsed column', () => {
    render(
      <LifecycleTimelineTicks
        ticks={[{ id: 'a', label: '30d' }]}
        grid={{ gridTemplateColumns: '0fr' }}
      />
    );

    const cell = screen.getByTestId('lifecycleTimeline-tick-a').parentElement?.parentElement;
    expect(cell).toHaveStyle({ minWidth: '0' });
  });

  it('names the end marker bar and describes its age range', () => {
    render(<LifecycleTimelineTrack items={items} grid={grid} aria-label="Phases" />);

    const bar = screen.getByTestId('lifecycleTimeline-period-delete');
    expect(bar).toHaveAttribute('aria-label', 'Delete phase');
    const describedBy = bar.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(bar.querySelector(`[id="${describedBy}"]`)).toHaveTextContent('After 30d');
  });
});

describe('useGridColumnsTransitionCss', () => {
  const theme = { animation: { normal: '250ms' } } as unknown as EuiThemeComputed;

  it('animates when the number of tracks stays the same', () => {
    const { result, rerender } = renderHook(
      ({ columns }) => useGridColumnsTransitionCss(theme, columns),
      { initialProps: { columns: '1fr 2fr' } }
    );
    rerender({ columns: '2fr 1fr' });

    expect(result.current).toBeDefined();
  });

  it('does not animate when disabled', () => {
    const { result } = renderHook(() => useGridColumnsTransitionCss(theme, '1fr 2fr', false));

    expect(result.current).toBeUndefined();
  });

  it('does not animate when the number of tracks changes', () => {
    const { result, rerender } = renderHook(
      ({ columns }) => useGridColumnsTransitionCss(theme, columns),
      { initialProps: { columns: 'repeat(2, 1fr)' } }
    );
    rerender({ columns: 'repeat(3, 1fr)' });

    expect(result.current).toBeUndefined();
  });
});
