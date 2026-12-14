/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import type { SessionWaterfallLayout } from '../utils/session_timeline';
import { createVisibleRangeStore } from '../utils/visible_range';
import { ScrollHighlight } from './scroll_highlight';

const layout: SessionWaterfallLayout = {
  totalMs: 100_000,
  segments: [
    { index: 0, page: '/', offsetPercent: 0, widthPercent: 10 },
    { index: 1, page: '/a', offsetPercent: 10, widthPercent: 30 },
    { index: 2, page: '/b', offsetPercent: 40, widthPercent: 20 },
    { index: 3, page: '/c', offsetPercent: 60, widthPercent: 40 },
  ],
  errorMarkers: [],
  frustrationMarkers: [],
};

const renderHighlight = () => {
  const store = createVisibleRangeStore();
  render(
    <EuiProvider>
      <ScrollHighlight store={store} layout={layout} />
    </EuiProvider>
  );
  return store;
};

const highlight = () => screen.queryByTestId('digitalExperienceTimelineScrollPosition');

describe('ScrollHighlight', () => {
  it('draws nothing while the journey is not on the screen', () => {
    renderHighlight();

    expect(highlight()).not.toBeInTheDocument();
  });

  it('covers the visits on the screen, from the start of the first to the end of the last', () => {
    const store = renderHighlight();

    act(() => store.set({ first: 1, last: 2 }));

    // From where the second visit starts, 10%, to where the third ends, 60%.
    expect(highlight()).toHaveStyle({ left: '10%', width: '50%' });
  });

  it('follows the scroll, and goes when the journey does', () => {
    const store = renderHighlight();

    act(() => store.set({ first: 3, last: 3 }));
    expect(highlight()).toHaveStyle({ left: '60%', width: '40%' });
    act(() => store.set({ first: 0, last: 1 }));
    expect(highlight()).toHaveStyle({ left: '0%', width: '40%' });
    act(() => store.set(null));
    expect(highlight()).not.toBeInTheDocument();
  });

  it('draws nothing when every visit is on the screen, which is nothing to point at', () => {
    const store = renderHighlight();

    act(() => store.set({ first: 0, last: 3 }));

    expect(highlight()).not.toBeInTheDocument();
  });

  it('takes no pointer events, as it is drawn over the bar that is clicked', () => {
    const store = renderHighlight();

    act(() => store.set({ first: 0, last: 0 }));

    expect(highlight()).toHaveStyle({ pointerEvents: 'none' });
  });

  it('draws nothing for a visit the layout does not have', () => {
    const store = renderHighlight();

    act(() => store.set({ first: 2, last: 9 }));

    expect(highlight()).not.toBeInTheDocument();
  });
});
