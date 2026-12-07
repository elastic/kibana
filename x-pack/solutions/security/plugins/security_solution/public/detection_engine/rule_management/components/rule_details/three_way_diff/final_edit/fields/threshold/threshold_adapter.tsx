/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import type { DiffableRule } from '@kbn/security-solution-detection-common';
import { useDiffableRuleDataView } from '../hooks/use_diffable_rule_data_view';
import { ThresholdEdit } from '../../../../../../../rule_creation/components/threshold_edit';

interface ThresholdAdapterProps {
  finalDiffableRule: DiffableRule;
}

export function ThresholdAdapter({ finalDiffableRule }: ThresholdAdapterProps): JSX.Element {
  const { dataView } = useDiffableRuleDataView(finalDiffableRule);

  const esFields = dataView?.fields ?? [];

  return <ThresholdEdit path="threshold" esFields={esFields} />;
}
