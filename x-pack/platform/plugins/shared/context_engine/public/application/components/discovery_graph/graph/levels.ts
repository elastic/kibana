/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiThemeComputed } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../../common/dreaming';
import { KI_LABEL_MIN_RADIUS_PX, TYPE_LABEL_MIN_RADIUS_PX } from '../constants';

export type LevelId = 'group' | 'type' | 'ki';
export type GroupId = 'fact' | 'entity';
/** Maps to a React Flow node type. */
export type NodeShape = 'circle' | 'diamond' | 'dot';

interface LevelConfig {
  shape: NodeShape;
  depth: number;
  /** Whether a click zooms into nodes of this level. */
  isFocusable: boolean;
  /** Whether the node keeps its label while it is the focused node. */
  isLabeledWhenFocused: boolean;
  /** Group and type names are capitalized like the list view; KI titles keep their own casing. */
  isLabelCapitalized: boolean;
  /** Opacity while the focus is elsewhere, or, for KIs, while another KI is selected. */
  dimmedOpacity: number;
  /** On-screen radius the node needs before its label shows. */
  labelMinRadiusPx: number;
}

export const LEVELS: Record<LevelId, LevelConfig> = {
  group: {
    shape: 'circle',
    depth: 0,
    isFocusable: true,
    isLabeledWhenFocused: false,
    isLabelCapitalized: true,
    dimmedOpacity: 0.3,
    labelMinRadiusPx: 0,
  },
  type: {
    shape: 'diamond',
    depth: 1,
    isFocusable: true,
    isLabeledWhenFocused: true,
    isLabelCapitalized: true,
    dimmedOpacity: 0.4,
    labelMinRadiusPx: TYPE_LABEL_MIN_RADIUS_PX,
  },
  ki: {
    shape: 'dot',
    depth: 2,
    isFocusable: false,
    isLabeledWhenFocused: false,
    isLabelCapitalized: false,
    dimmedOpacity: 0.3,
    labelMinRadiusPx: KI_LABEL_MIN_RADIUS_PX,
  },
};

/** Layers above `LEVELS.ki.depth`, bottom to top: edges, then the KIs they connect, then edge labels. */
export const EDGE_Z_INDEX = LEVELS.ki.depth + 1;
export const RELATED_KI_Z_INDEX = LEVELS.ki.depth + 2;
export const EDGE_LABEL_Z_INDEX = LEVELS.ki.depth + 3;

interface GroupConfig {
  id: GroupId;
  /** KI types starting with this belong to the group. */
  prefix: string;
  getLabel: () => string;
  /** Names one document of the group, e.g. in the badge of a selected document. */
  getSingularLabel: () => string;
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
    getSingularLabel: () =>
      i18n.translate('xpack.contextEngine.discoveryGraph.factGroupSingularLabel', {
        defaultMessage: 'Fact',
      }),
  },
  {
    id: 'entity',
    prefix: ENTITY_TYPE_PREFIX,
    getLabel: () =>
      i18n.translate('xpack.contextEngine.discoveryGraph.entitiesGroupLabel', {
        defaultMessage: 'Entities',
      }),
    getSingularLabel: () =>
      i18n.translate('xpack.contextEngine.discoveryGraph.entityGroupSingularLabel', {
        defaultMessage: 'Entity',
      }),
  },
];

/** Shared by a group, its types and their KIs. */
export const GROUP_COLORS: Record<GroupId, (euiTheme: EuiThemeComputed) => string> = {
  fact: (euiTheme) => euiTheme.colors.borderStrongPrimary,
  entity: (euiTheme) => euiTheme.colors.borderStrongAssistance,
};

export const getGroupForType = (type: string): GroupConfig | undefined =>
  GROUPS.find(({ prefix }) => type.startsWith(prefix));
