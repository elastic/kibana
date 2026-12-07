/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { keyframes } from '@emotion/react';
import type { EuiBadgeProps } from '@elastic/eui';
import type { TrailNode, TrailVerdict } from '@kbn/alertzero-common';
import { getExecutionStatusKind } from './trail_status';
import type { ExecutionStatusKind } from './trail_status';
import { STATUS_LABELS } from './translations';

/** What the list, the cards and the pills share, so one rule is written once. */

export type GroupNode = Extract<TrailNode, { type: 'classification' | 'triage_decision' }>;

/** A node that stands for a group of alerts (verdict or decision). */
export const isGroupNode = (node: TrailNode): node is GroupNode =>
  node.type === 'classification' || node.type === 'triage_decision';

export type VerdictColor = 'danger' | 'success' | 'warning' | 'subdued';

/** The color of a verdict on the list badges, the alert rows and the node cards. */
export const VERDICT_COLORS: Readonly<Record<TrailVerdict, VerdictColor>> = {
  true_positive: 'danger',
  false_positive: 'success',
  inconclusive: 'warning',
  no_verdict: 'subdued',
};

/**
 * The badge color of a verdict: the subdued color is the hollow badge, and a verdict this UI does
 * not know (a newer server) is hollow too.
 */
export const getVerdictBadgeColor = (verdict: string): EuiBadgeProps['color'] => {
  if (!Object.prototype.hasOwnProperty.call(VERDICT_COLORS, verdict)) return 'hollow';
  const color = VERDICT_COLORS[verdict as TrailVerdict];
  return color === 'subdued' ? 'hollow' : color;
};

/** The health dot color of each kind of execution status. */
export const EXECUTION_STATUS_COLORS: Readonly<Record<ExecutionStatusKind, string>> = {
  completed: 'success',
  in_progress: 'primary',
  failed: 'danger',
  other: 'subdued',
};

/** A workflow execution status as text: a known group by its label, any other status as it is. */
export const getExecutionStatusLabel = (status: string): string => {
  switch (getExecutionStatusKind(status)) {
    case 'completed':
      return STATUS_LABELS.completed;
    case 'in_progress':
      return STATUS_LABELS.inProgress;
    case 'failed':
      return STATUS_LABELS.failed;
    default:
      return status;
  }
};

/**
 * Keyframes that pulse opacity between 1 and `minOpacity` (opacity only, which the compositor
 * animates without repainting). The node ring and the connector pill pulse to different depths, so
 * each passes its own minimum.
 */
export const createPulseKeyframes = (minOpacity: number) => keyframes`
  0%, 100% { opacity: 1; }
  50% { opacity: ${minOpacity}; }
`;
