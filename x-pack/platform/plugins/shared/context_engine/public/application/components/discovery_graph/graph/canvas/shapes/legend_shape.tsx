/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiIcon, mathWithUnits, useEuiTheme } from '@elastic/eui';
import React from 'react';
import type { NodeShape } from '../../levels';
import { LegendSlot } from './legend_slot';
import { ShapeFigure } from './shape_figure';

const LEGEND_FIGURE_BORDER_ALPHA = 1;
const LEGEND_FIGURE_BACKGROUND_ALPHA = 0.16;

export interface LegendShapeProps {
  shape: NodeShape;
  /** Defaults to the subdued text color. */
  color?: string;
}

export const LegendShape = ({
  shape,
  color: colorOverride,
}: LegendShapeProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const color = colorOverride ?? euiTheme.colors.textSubdued;
  const slotTestSubj = `contextDiscoveryGraphLegendShape-${shape}`;

  if (shape === 'dot') {
    return (
      <LegendSlot data-test-subj={slotTestSubj}>
        <EuiIcon
          type="dot"
          color={color}
          size="m"
          aria-hidden
          data-test-subj="contextDiscoveryGraphLegendDotIcon"
        />
      </LegendSlot>
    );
  }

  return (
    <LegendSlot data-test-subj={slotTestSubj}>
      <ShapeFigure
        shape={shape}
        color={color}
        borderWidth={mathWithUnits(euiTheme.border.width.thin, (value) => value)}
        size={euiTheme.size.m}
        borderAlpha={LEGEND_FIGURE_BORDER_ALPHA}
        backgroundAlpha={LEGEND_FIGURE_BACKGROUND_ALPHA}
        data-test-subj="contextDiscoveryGraphLegendShapeFigure"
      />
    </LegendSlot>
  );
};
