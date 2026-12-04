/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiThemeComputed } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../../common/dreaming';

export type LevelId = 'group' | 'type' | 'ki';
export type GroupId = 'fact' | 'entity';
/** Maps to a React Flow node type. */
export type NodeShape = 'circle' | 'dot';

interface LevelConfig {
  shape: NodeShape;
  /** Whether a click zooms into nodes of this level. */
  isFocusable: boolean;
  /** Children are drawn above their parent. */
  zIndex: number;
  getColor: (euiTheme: EuiThemeComputed) => string;
}

export const LEVELS: Record<LevelId, LevelConfig> = {
  group: {
    shape: 'circle',
    isFocusable: true,
    zIndex: 1,
    getColor: (euiTheme) => euiTheme.colors.backgroundLightAccent,
  },
  type: {
    shape: 'circle',
    isFocusable: true,
    zIndex: 2,
    getColor: (euiTheme) => euiTheme.colors.backgroundLightAccent,
  },
  ki: {
    shape: 'dot',
    isFocusable: false,
    zIndex: 3,
    getColor: (euiTheme) => euiTheme.colors.backgroundLightDanger,
  },
};

interface GroupConfig {
  id: GroupId;
  /** KI types starting with this belong to the group. */
  prefix: string;
  getLabel: () => string;
}

/** In display order. */
export const GROUPS: readonly GroupConfig[] = [
  {
    id: 'fact',
    prefix: FACT_TYPE_PREFIX,
    getLabel: () =>
      i18n.translate('xpack.contextEngine.discoveryGraph.factsGroupLabel', {
        defaultMessage: 'Facts',
      }),
  },
  {
    id: 'entity',
    prefix: ENTITY_TYPE_PREFIX,
    getLabel: () =>
      i18n.translate('xpack.contextEngine.discoveryGraph.entitiesGroupLabel', {
        defaultMessage: 'Entities',
      }),
  },
];

export const getGroupForType = (type: string): GroupConfig | undefined =>
  GROUPS.find(({ prefix }) => type.startsWith(prefix));
