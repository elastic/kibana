/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import React from 'react';
import { LegendSlot } from './legend_slot';

interface LegendSwatchProps {
  color: string;
  /** Set on the colored square, not on the slot around it. */
  'data-test-subj'?: string;
}

export const LegendSwatch = ({
  color,
  'data-test-subj': dataTestSubj,
}: LegendSwatchProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const swatchCss = css({
    width: euiTheme.size.m,
    height: euiTheme.size.m,
    borderRadius: euiTheme.border.radius.inline,
    backgroundColor: color,
  });

  return (
    <LegendSlot>
      <div css={swatchCss} data-test-subj={dataTestSubj} />
    </LegendSlot>
  );
};
