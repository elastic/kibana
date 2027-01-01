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

  it('draws 13px tick lines by default and 8px ones when small', () => {
    const ticks = [{ id: 'a', label: '0d' }];
    const { rerender } = render(<LifecycleTimelineTicks ticks={ticks} grid={grid} />);
    const getTickLine = () => screen.getByText('0d').parentElement?.previousElementSibling;

    expect(getTickLine()).toHaveStyle({ height: '13px' });

    rerender(<LifecycleTimelineTicks ticks={ticks} grid={grid} tickLineHeight="small" />);

    expect(getTickLine()).toHaveStyle({ height: '8px' });
  });

  it('rounds the track and its bars more in the contrast variant', () => {
    const { rerender } = render(
      <LifecycleTimelineTrack items={items} grid={grid} aria-label="Phases" />
    );
    const getTrack = () => screen.getByRole('list', { name: 'Phases' });
    const getBar = () => screen.getByTestId('lifecycleTimeline-period-hot');

    expect(getTrack()).toHaveStyle({ borderRadius: '8px' });
    expect(getBar()).toHaveStyle({ borderRadius: '4px' });

    rerender(
      <LifecycleTimelineTrack items={items} grid={grid} aria-label="Phases" variant="contrast" />
    );

    expect(getTrack()).toHaveStyle({ borderRadius: '12px' });
    expect(getBar()).toHaveStyle({ borderRadius: '8px' });
  });

  it('names the end marker bar and describes its age range', () => {
    render(<LifecycleTimelineTrack items={items} grid={grid} aria-label="Phases" />);

    const bar = screen.getByTestId('lifecycleTimeline-period-delete');
    expect(bar).toHaveAttribute('aria-label', 'Delete phase');
    const describedBy = bar.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(bar.querySelector(`[id="${describedBy}"]`)).toHaveTextContent('From 30d to ∞');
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
