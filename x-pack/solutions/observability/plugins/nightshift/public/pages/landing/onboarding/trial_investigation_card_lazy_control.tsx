/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';

/** Test-only mock card used by the automation_step Jest mock of InvestigationCard. */
export function MockTrialInvestigationCard({
  investigation,
  onClick,
}: {
  investigation: InvestigationSummary;
  onClick?: (value: InvestigationSummary) => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      data-test-subj="investigationCard"
      onClick={() => onClick?.(investigation)}
    />
  );
}

export {
  holdTrialInvestigationCardLoad,
  resetTrialInvestigationCardLoad,
  waitForTrialInvestigationCardImportGate,
} from './trial_investigation_card_import_gate';
