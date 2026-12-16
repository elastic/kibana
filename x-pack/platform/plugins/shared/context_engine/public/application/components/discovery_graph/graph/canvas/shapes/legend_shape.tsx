/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiIcon, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import React from 'react';
import type { NodeShape } from '../../levels';
import { ShapeFigure } from './shape_figure';

const LEGEND_SWATCH_PX = 10;

const LegendSlot = ({ children }: { children: React.ReactNode }): React.ReactElement => {
  const { euiTheme } = useEuiTheme();

  return (
    <EuiFlexGroup
      alignItems="center"
      justifyContent="center"
      gutterSize="none"
      responsive={false}
      css={css({
        width: euiTheme.size.base,
        height: euiTheme.size.base,
        flexShrink: 0,
      })}
      aria-hidden
    >
      {children}
    </EuiFlexGroup>
  );
};

export const LegendShape = ({ shape }: { shape: NodeShape }): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const color = euiTheme.colors.textSubdued;

  if (shape === 'dot') {
    return (
      <LegendSlot>
        <EuiIcon type="dot" color={color} size="m" aria-hidden />
      </LegendSlot>
    );
  }

  return (
    <LegendSlot>
      <ShapeFigure
        shape={shape}
        color={color}
        borderWidth={euiTheme.border.width.thin}
        size={euiTheme.size.m}
        borderAlpha={1}
        backgroundAlpha={0.16}
      />
    </LegendSlot>
  );
};

export const LegendSwatch = ({ color }: { color: string }): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const swatchCss = css({
    width: LEGEND_SWATCH_PX,
    height: LEGEND_SWATCH_PX,
    borderRadius: euiTheme.border.radius.inline,
    backgroundColor: color,
  });

  return (
    <LegendSlot>
      <div css={swatchCss} />
    </LegendSlot>
  );
};
