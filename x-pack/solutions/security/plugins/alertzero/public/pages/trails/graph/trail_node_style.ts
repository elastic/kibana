/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EuiThemeComputed } from '@elastic/eui';
import type { TrailNode, TrailOutcome } from '@kbn/alertzero-common';
import { VERDICT_COLORS } from '../trail_shared';

export type NodeColor =
  | 'primary'
  | 'success'
  | 'warning'
  | 'danger'
  | 'accent'
  | 'accentSecondary'
  | 'subdued';

export interface NodeStyle {
  icon: string;
  color: NodeColor;
}

/*
 * Icon names are the ones of the EUI version in this repo: `securitySignal`, `checkInCircleFilled`,
 * `compass` and `questionInCircle` do not exist there, so the nearest ones are used.
 */
const UNKNOWN_STYLE: NodeStyle = { icon: 'question', color: 'subdued' };

const OUTCOME_COLORS: Readonly<Record<TrailOutcome, NodeColor>> = {
  closed_as_false_positive: 'success',
  awaiting_decision: 'warning',
  expired: 'subdued',
  dismissed: 'subdued',
  no_action: 'subdued',
  rejected: 'danger',
  action_failed: 'danger',
  triage_failed: 'danger',
};

const hasKey = <T extends object>(record: T, key: string): key is Extract<keyof T, string> =>
  Object.prototype.hasOwnProperty.call(record, key);

/** The icon and color of a node card: by node type, and by verdict or outcome where it has one. */
export const getNodeStyle = (node: TrailNode): NodeStyle => {
  switch (node.type) {
    case 'detection_rule':
      return { icon: 'radar', color: 'primary' };
    case 'alerts':
      return { icon: 'bell', color: 'danger' };
    case 'triage_batch':
      return { icon: 'play', color: 'primary' };
    case 'evidence':
      return { icon: 'documents', color: 'accentSecondary' };
    case 'classification': {
      const { verdict } = node.details;
      return hasKey(VERDICT_COLORS, verdict)
        ? { icon: 'shield', color: VERDICT_COLORS[verdict] }
        : UNKNOWN_STYLE;
    }
    case 'triage_decision':
      return { icon: 'routeSplit', color: 'accent' };
    case 'investigation':
      return { icon: 'folderOpen', color: 'primary' };
    case 'proposal':
      return { icon: 'flag', color: 'warning' };
    case 'proposal_creation':
      return { icon: 'plusCircle', color: 'accentSecondary' };
    case 'review':
      return { icon: 'check', color: 'primary' };
    case 'outcome': {
      const { outcome } = node.details;
      return hasKey(OUTCOME_COLORS, outcome)
        ? { icon: 'checkCircleFill', color: OUTCOME_COLORS[outcome] }
        : UNKNOWN_STYLE;
    }
    case 'connector':
      // Connectors are drawn by the pill; only the generic card shows one, with this link icon.
      return { icon: 'link', color: 'subdued' };
    default:
      return UNKNOWN_STYLE;
  }
};

export interface NodeColorTokens {
  /** Background of the icon box. */
  background: string;
  /** Color of the icon. */
  icon: string;
}

/** Maps a node color to the EUI tokens that tint its icon box and icon. */
export const getNodeColorTokens = (
  { colors }: EuiThemeComputed,
  color: NodeColor
): NodeColorTokens => {
  switch (color) {
    case 'primary':
      return { background: colors.backgroundLightPrimary, icon: colors.primary };
    case 'success':
      return { background: colors.backgroundLightSuccess, icon: colors.success };
    case 'warning':
      return { background: colors.backgroundLightWarning, icon: colors.warning };
    case 'danger':
      return { background: colors.backgroundLightDanger, icon: colors.danger };
    case 'accent':
      return { background: colors.backgroundLightAccent, icon: colors.accent };
    case 'accentSecondary':
      return {
        background: colors.backgroundLightAccentSecondary,
        icon: colors.accentSecondary,
      };
    default:
      return { background: colors.backgroundBaseSubdued, icon: colors.textSubdued };
  }
};
