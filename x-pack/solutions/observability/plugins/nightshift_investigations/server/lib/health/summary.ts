/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HealthSummary } from '../../../common/health';
import type { NightshiftAutomationRecord } from '../automations/types';

export const getHealthSummary = (automations: NightshiftAutomationRecord[]): HealthSummary => {
  const enabled = automations.filter(({ isEnabled }) => isEnabled);
  return {
    automations: automations.length,
    enabledAutomations: enabled.length,
    alertTriggeredAutomations: enabled.filter(({ trigger }) =>
      trigger.rows.some(({ kind }) => kind === 'alert')
    ).length,
    connectorReferences: enabled.reduce(
      (count, { completions }) =>
        count + completions.filter(({ connectorId }) => connectorId).length,
      0
    ),
  };
};
