/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiText, useEuiTheme } from '@elastic/eui';
import { getPeriodFadeInCss, useGridColumnsTransitionCss } from './animations';
import { getTicksStyles } from './styles';
import type {
  LifecycleTimelineEndLabel,
  LifecycleTimelineGrid,
  LifecycleTimelineTick,
  LifecycleTimelineTickLineHeight,
} from './types';

export interface LifecycleTimelineTicksProps {
  ticks: LifecycleTimelineTick[];
  grid: LifecycleTimelineGrid;
  /** Shown at the end of the last tick's column. Leave it out for no label and no line at the end. */
  endLabel?: LifecycleTimelineEndLabel;
  testSubjPrefix?: string;
  /** Set it to false for changes that should snap instead of animating the widths. */
  animateGridChanges?: boolean;
  /** Height of the tick lines: `normal` is 13px, `small` is 8px. */
  tickLineHeight?: LifecycleTimelineTickLineHeight;
}

/** Boundary labels under the track. Hidden from screen readers: the bars carry their age range. */
export const LifecycleTimelineTicks = ({
  ticks,
  grid,
  endLabel,
  testSubjPrefix = 'lifecycleTimeline',
  animateGridChanges = true,
  tickLineHeight = 'normal',
}: LifecycleTimelineTicksProps) => {
  const { euiTheme } = useEuiTheme();
  const styles = getTicksStyles(euiTheme, grid, tickLineHeight);
  const gridTransitionCss = useGridColumnsTransitionCss(
    euiTheme,
    grid.gridTemplateColumns,
    animateGridChanges
  );
  const fadeInCss = getPeriodFadeInCss(euiTheme);
  const lastIndex = ticks.length - 1;

  return (
    <div css={[styles.ticks, gridTransitionCss]} aria-hidden={true}>
      {ticks.map(({ id, label, gridColumn, isInvalid, 'data-test-subj': tickTestSubj }, index) => (
        <div key={id} css={[{ gridColumn }, fadeInCss]}>
          <div
            css={[
              styles.tickLine,
              index === 0 && styles.firstTickLine,
              index === lastIndex && endLabel === undefined && styles.openEndTickLine,
            ]}
          />
          <EuiFlexGroup
            justifyContent={label === '' ? 'flexEnd' : 'spaceBetween'}
            gutterSize="none"
            responsive={false}
            css={styles.tickLabels}
          >
            {label !== '' && (
              <EuiText
                size="xs"
                color={isInvalid ? 'danger' : 'subdued'}
                css={styles.startLabel}
                data-test-subj={
                  tickTestSubj ?? `${testSubjPrefix}-tick-${id}${isInvalid ? '-invalid' : ''}`
                }
              >
                {label}
              </EuiText>
            )}
            {index === lastIndex && endLabel !== undefined && (
              <EuiText
                size="xs"
                color="subdued"
                css={endLabel.isInfinite && styles.endLabel}
                data-test-subj={endLabel['data-test-subj'] ?? `${testSubjPrefix}-retention`}
              >
                {endLabel.label}
              </EuiText>
            )}
          </EuiFlexGroup>
        </div>
      ))}
    </div>
  );
};
