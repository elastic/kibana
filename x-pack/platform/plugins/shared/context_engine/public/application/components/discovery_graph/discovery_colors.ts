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

type CircleKind = 'group' | 'type' | 'ki' | 'kiSlot';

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
    case 'kiSlot':
      return { color: euiTheme.colors.success, fillAlpha: 0.16 };
  }
};

/** Preview fill uses the child kind: types in groups, KIs in types. */
const previewChildColor = (kind: CircleKind, euiTheme: EuiThemeComputed): string => {
  if (kind === 'group') {
    return euiTheme.colors.darkShade;
  }
  return euiTheme.colors.success;
};

const nodeKindForColors = (node: DiscoveryNode): CircleKind => node.kind;

export const getKindColors = (
  node: DiscoveryNode,
  euiTheme: EuiThemeComputed,
  visibility: DiscoveryVisibility
): KindColors => {
  const kind = nodeKindForColors(node);

  if (visibility === 'preview') {
    const childColor = previewChildColor(kind, euiTheme);
    return {
      fill: transparentize(childColor, 0.14),
      hoverFill: transparentize(childColor, 0.14),
      border: transparentize(childColor, 0.5),
      stroke: undefined,
    };
  }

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