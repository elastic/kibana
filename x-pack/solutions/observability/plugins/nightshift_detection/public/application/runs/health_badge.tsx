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
  if (error !== undefined) {
    return (
      <EuiToolTip content={`Could not read the health: ${error}`}>
        <EuiBadge
          tabIndex={0}
          color="hollow"
          data-test-subj="nightshiftDetectionInspectorHealthBadge"
        >
          Engine: health unknown
        </EuiBadge>
      </EuiToolTip>
    );
  }
  if (health === undefined) {
    return null;
  }

  const { status, reasons } = health;
  return (
    <EuiToolTip content={reasons.length > 0 ? reasons.join(' ') : 'Every strategy is keeping up.'}>
      <EuiBadge
        tabIndex={0}
        color={STATUS_COLOR[status]}
        data-test-subj="nightshiftDetectionInspectorHealthBadge"
      >
        Engine: {status.replace(/_/g, ' ')}
      </EuiBadge>
    </EuiToolTip>
  );
}
