/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { transparentize, type EuiThemeComputed } from '@elastic/eui';
import type { DiscoveryNode, DiscoveryVisibility } from './discovery_types';

export interface KindColors {
  fill: string;
  hoverFill: string;
  border: string;
  stroke: string | undefined;
}

type CircleKind = 'group' | 'type' | 'ki';

const baseKindColor = (
  kind: CircleKind,
  euiTheme: EuiThemeComputed
): { color: string; fillAlpha: number } => {
  switch (kind) {
    case 'group':
      return { color: euiTheme.colors.primary, fillAlpha: 0.1 };
    case 'type':
      return { color: euiTheme.colors.darkShade, fillAlpha: 0.1 };
    case 'ki':
      return { color: euiTheme.colors.success, fillAlpha: 0.16 };
  }
};

const nodeKindForColors = (node: DiscoveryNode): CircleKind => node.kind;

export const getKindColors = (
  node: DiscoveryNode,
  euiTheme: EuiThemeComputed,
  visibility: DiscoveryVisibility
): KindColors => {
  const kind = nodeKindForColors(node);
  const base = baseKindColor(kind, euiTheme);

  if (visibility === 'container') {
    return {
      fill: transparentize(base.color, 0.02),
      hoverFill: transparentize(base.color, 0.04),
      border: transparentize(base.color, 0.5),
      stroke: transparentize(base.color, 0.5),
    };
  }

  return {
    fill: transparentize(base.color, base.fillAlpha),
    hoverFill: transparentize(base.color, base.fillAlpha + 0.1),
    border: transparentize(base.color, 0.8),
    stroke: transparentize(base.color, 0.8),
  };
};