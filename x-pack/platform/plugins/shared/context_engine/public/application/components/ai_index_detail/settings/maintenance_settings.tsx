/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFormRow, EuiRange } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import {
  MAINTENANCE_CONFLICT_RESOLUTIONS,
  type MaintenanceConflictResolution,
} from '../../../../../common/dreaming';

const MODES: Readonly<Record<MaintenanceConflictResolution, { label: string; help: string }>> = {
  review_all: {
    label: i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.maintenance.reviewAllLabel', {
      defaultMessage: 'Review all',
    }),
    help: i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.maintenance.reviewAllHelp', {
      defaultMessage: 'Every changed value and conflict is left for a person to review.',
    }),
  },
  conservative: {
    label: i18n.translate(
      'xpack.contextEngine.aiIndexDetail.dreaming.maintenance.conservativeLabel',
      { defaultMessage: 'Conservative' }
    ),
    help: i18n.translate(
      'xpack.contextEngine.aiIndexDetail.dreaming.maintenance.conservativeHelp',
      {
        defaultMessage:
          'Settles changed values it is sure about. Conflicts are left for a person to review.',
      }
    ),
  },
  balanced: {
    label: i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.maintenance.balancedLabel', {
      defaultMessage: 'Balanced',
    }),
    help: i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.maintenance.balancedHelp', {
      defaultMessage:
        'Settles changed values and conflicts it is sure about. Ties are left for a person to review.',
    }),
  },
  auto: {
    label: i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.maintenance.autoLabel', {
      defaultMessage: 'Auto',
    }),
    help: i18n.translate('xpack.contextEngine.aiIndexDetail.dreaming.maintenance.autoHelp', {
      defaultMessage:
        'Settles changed values and conflicts on its own. A few are still left for review, such as one that would replace an item a person edited.',
    }),
  },
};

const TICKS = MAINTENANCE_CONFLICT_RESOLUTIONS.map((mode, value) => ({
  value,
  label: MODES[mode].label,
}));

const conflictResolutionLabel = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.dreaming.maintenance.conflictResolutionLabel',
  { defaultMessage: 'Conflict resolution' }
);

interface MaintenanceSettingsProps {
  conflictResolution: MaintenanceConflictResolution;
  onChange: (conflictResolution: MaintenanceConflictResolution) => void;
  isDisabled?: boolean;
}

/** How much maintenance settles on its own, from reviewing everything to full auto. */
export const MaintenanceSettings = ({
  conflictResolution,
  onChange,
  isDisabled = false,
}: MaintenanceSettingsProps) => (
  <EuiFormRow label={conflictResolutionLabel} helpText={MODES[conflictResolution].help} fullWidth>
    <EuiRange
      disabled={isDisabled}
      min={0}
      max={MAINTENANCE_CONFLICT_RESOLUTIONS.length - 1}
      step={1}
      value={MAINTENANCE_CONFLICT_RESOLUTIONS.indexOf(conflictResolution)}
      onChange={(event) =>
        onChange(MAINTENANCE_CONFLICT_RESOLUTIONS[Number(event.currentTarget.value)])
      }
      showTicks
      ticks={TICKS}
      aria-valuetext={MODES[conflictResolution].label}
      fullWidth
      data-test-subj="contextAiIndexMaintenanceConflictResolution"
    />
  </EuiFormRow>
);
