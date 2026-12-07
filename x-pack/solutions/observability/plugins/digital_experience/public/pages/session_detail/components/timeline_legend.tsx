/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiFlexGroup, EuiFlexItem, EuiText, euiPaletteColorBlind } from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import type { SessionPageVisit } from '../../../../common/sessions';
import { UNKNOWN_PAGE } from '../../../labels';

const componentStyles = {
  swatch: ({ euiTheme }: UseEuiTheme) =>
    css({
      display: 'inline-block',
      width: euiTheme.size.s,
      height: euiTheme.size.s,
      borderRadius: euiTheme.border.radius.small,
      marginRight: euiTheme.size.xs,
    }),
};

/** A color per page, the same for each visit of the page, in order of first visit. */
export const pageColors = (pageVisits: SessionPageVisit[]): Map<string, string> => {
  const palette = euiPaletteColorBlind({ rotations: 2 });
  const colors = new Map<string, string>();
  for (const { page } of pageVisits) {
    // Every visit with no page shares one colour, as the waterfall gives them one label.
    const key = page ?? UNKNOWN_PAGE;
    if (!colors.has(key)) {
      colors.set(key, palette[colors.size % palette.length]);
    }
  }
  return colors;
};

/** What each colour of the waterfall is a page of. */
export function TimelineLegend({ colors }: { colors: Map<string, string> }) {
  const styles = useMemoCss(componentStyles);
  return (
    <EuiFlexGroup
      gutterSize="m"
      wrap
      responsive={false}
      data-test-subj="digitalExperienceTimelineLegend"
    >
      {[...colors].map(([page, color]) => (
        <EuiFlexItem grow={false} key={page}>
          <EuiText size="xs" color="subdued">
            <span css={styles.swatch} style={{ background: color }} aria-hidden={true} />
            {page}
          </EuiText>
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );
}
