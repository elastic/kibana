/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { useEuiTheme } from '@elastic/eui';
import { getPeriodFadeInCss, useGridColumnsTransitionCss } from './animations';
import { LifecycleTimelinePeriodBar } from './lifecycle_timeline_period';
import { getTrackStyles } from './styles';
import type {
  LifecycleTimelineGrid,
  LifecycleTimelineTrackItem,
  LifecycleTimelineTrackVariant,
} from './types';

export interface LifecycleTimelineTrackProps {
  items: LifecycleTimelineTrackItem[];
  grid: LifecycleTimelineGrid;
  /** Accessible label of the list of periods. */
  'aria-label': string;
  testSubjPrefix?: string;
  /** Set it to false for changes that should snap instead of animating the widths. */
  animateGridChanges?: boolean;
  /** `contrast` sets the track apart from a subdued background, such as a flyout footer. */
  variant?: LifecycleTimelineTrackVariant;
}

export const LifecycleTimelineTrack = ({
  items,
  grid,
  'aria-label': ariaLabel,
  testSubjPrefix = 'lifecycleTimeline',
  animateGridChanges = true,
  variant = 'subdued',
}: LifecycleTimelineTrackProps) => {
  const { euiTheme } = useEuiTheme();
  const styles = getTrackStyles(euiTheme, grid, variant);
  const gridTransitionCss = useGridColumnsTransitionCss(
    euiTheme,
    grid.gridTemplateColumns,
    animateGridChanges
  );
  const fadeInCss = getPeriodFadeInCss(euiTheme);

  return (
    <ul css={[styles.track, gridTransitionCss]} aria-label={ariaLabel}>
      {items.map((item) => (
        <li
          key={item.period.id}
          css={[
            styles.periodCell,
            item.period.isEndMarker && styles.endMarkerCell,
            { gridColumn: item.gridColumn },
            fadeInCss,
          ]}
        >
          <LifecycleTimelinePeriodBar
            item={item}
            testSubjPrefix={testSubjPrefix}
            variant={variant}
          />
        </li>
      ))}
    </ul>
  );
};
