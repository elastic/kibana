/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiToolTip } from '@elastic/eui';
import type { EngineHealth, EngineHealthStatus } from '../../../common/health';

// Keyed by status, so a status added to the union fails to compile until it has a color.
const STATUS_COLOR: Record<EngineHealthStatus, string> = {
  healthy: 'success',
  degraded: 'warning',
  stalled: 'danger',
  not_set_up: 'default',
  paused: 'hollow',
};

interface HealthBadgeProps {
  health?: EngineHealth;
  /** Why the latest read failed; the badge then says the health is unknown. */
  error?: string;
}

/** The engine's health in the space, with the reasons it is not healthy on hover. */
export function HealthBadge({ health, error }: HealthBadgeProps) {
  if (error === undefined && health === undefined) {
    return null;
  }

  const { color, label, tooltip } =
    error !== undefined || health === undefined
      ? { color: 'hollow', label: 'health unknown', tooltip: `Could not read the health: ${error}` }
      : {
          color: STATUS_COLOR[health.status],
          label: health.status.replace(/_/g, ' '),
          tooltip: health.reasons.join(' ') || 'Every strategy is keeping up.',
        };
  return (
    <EuiToolTip content={tooltip}>
      <EuiBadge tabIndex={0} color={color} data-test-subj="nightshiftDetectionInspectorHealthBadge">
        Engine: {label}
      </EuiBadge>
    </EuiToolTip>
  );
}
