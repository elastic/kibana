/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { transparentize, type EuiThemeComputed } from '@elastic/eui';
import type { DiscoveryNode, DiscoveryVisibility } from '../../types';
import { LEVELS, VISIBILITY_STYLES } from '../levels';

export const getNodeColors = (
  node: DiscoveryNode,
  euiTheme: EuiThemeComputed,
  visibility: DiscoveryVisibility
): { fill: string; hoverFill: string; border: string } => {
  const level = LEVELS[node.level];
  const {
    fillAlpha = level.fillAlpha,
    hoverFillAlpha = fillAlpha + 0.1,
    borderAlpha,
  } = VISIBILITY_STYLES[visibility];
  const color = level.getColor(euiTheme);
  return {
    fill: transparentize(color, fillAlpha),
    hoverFill: transparentize(color, hoverFillAlpha),
    border: transparentize(color, borderAlpha),
  };
};
