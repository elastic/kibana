/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiThemeComputed } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../../common/dreaming';
import type { DiscoveryVisibility } from '../types';

export type LevelId = 'group' | 'type' | 'ki';
export type GroupId = 'fact' | 'entity';
export type LabelPlacement = 'inside' | 'below';

interface LevelConfig {
  /** Position in the hierarchy. The whole graph is depth 0. */
  depth: number;
  /** Whether the camera can zoom into nodes of this level. */
  isFocusable: boolean;
  showsCount: boolean;
  getColor: (euiTheme: EuiThemeComputed) => string;
  /** Opacity of the circle fill, 0 to 1. */
  fillAlpha: number;
  label: {
    placement: LabelPlacement;
    /** Font size as a fraction of the circle radius. */
    fontRatio: number;
    /** Label width as a fraction of the circle radius. */
    widthRatio: number;
  };
  /** Largest child circle, as a fraction of this level's radius, when its children are packed. */
  maxChildRadiusRatio?: number;
}

export const LEVELS: Record<LevelId, LevelConfig> = {
  group: {
    depth: 1,
    isFocusable: true,
    showsCount: true,
    getColor: (euiTheme) => euiTheme.colors.primary,
    fillAlpha: 0.1,
    label: { placement: 'inside', fontRatio: 0.22, widthRatio: 1.7 },
    maxChildRadiusRatio: 0.1,
  },
  type: {
    depth: 2,
    isFocusable: true,
    showsCount: true,
    getColor: (euiTheme) => euiTheme.colors.darkShade,
    fillAlpha: 0.1,
    label: { placement: 'inside', fontRatio: 0.22, widthRatio: 1.7 },
    // KIs carry readable text, so they may be larger than the other children.
    maxChildRadiusRatio: 0.234,
  },
  ki: {
    depth: 3,
    isFocusable: false,
    showsCount: false,
    getColor: (euiTheme) => euiTheme.colors.success,
    fillAlpha: 0.16,
    label: { placement: 'below', fontRatio: 0.3, widthRatio: 1.8 },
  },
};

interface GroupConfig {
  id: GroupId;
  /** KI types starting with this belong to the group. */
  prefix: string;
  /** Horizontal centre of the group circle as a fraction of the world, when both groups are shown. */
  cxRatio: number;
  getLabel: () => string;
}

/** In display order. */
export const GROUPS: readonly GroupConfig[] = [
  {
    id: 'fact',
    prefix: FACT_TYPE_PREFIX,
    cxRatio: 0.25,
    getLabel: () =>
      i18n.translate('xpack.contextEngine.discoveryGraph.factsGroupLabel', {
        defaultMessage: 'Facts',
      }),
  },
  {
    id: 'entity',
    prefix: ENTITY_TYPE_PREFIX,
    cxRatio: 0.75,
    getLabel: () =>
      i18n.translate('xpack.contextEngine.discoveryGraph.entitiesGroupLabel', {
        defaultMessage: 'Entities',
      }),
  },
];

export const getGroupForType = (type: string): GroupConfig | undefined =>
  GROUPS.find(({ prefix }) => type.startsWith(prefix));

interface VisibilityStyle {
  opacity: number;
  isInteractive: boolean;
  showsLabel: boolean;
  /** Overrides the level's fill alpha. */
  fillAlpha?: number;
  /** Defaults to the fill alpha plus 0.1. */
  hoverFillAlpha?: number;
  borderAlpha: number;
}

export const VISIBILITY_STYLES: Record<DiscoveryVisibility, VisibilityStyle> = {
  visible: { opacity: 1, isInteractive: true, showsLabel: true, borderAlpha: 0.8 },
  container: {
    opacity: 1,
    isInteractive: true,
    showsLabel: true,
    fillAlpha: 0.02,
    hoverFillAlpha: 0.04,
    borderAlpha: 0.5,
  },
  dimmed: { opacity: 0.15, isInteractive: false, showsLabel: false, borderAlpha: 0.8 },
  hidden: { opacity: 0, isInteractive: false, showsLabel: false, borderAlpha: 0.8 },
};
