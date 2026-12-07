/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiDescriptionList } from '@elastic/eui';

import type { RiskScore as RiskScoreType } from '@kbn/security-solution-detection-common';
import * as ruleDetailsI18n from '../../../../translations';
import { RiskScore } from '../../../../rule_about_section';

interface RiskScoreReadOnlyProps {
  riskScore: RiskScoreType;
}

export function RiskScoreReadOnly({ riskScore }: RiskScoreReadOnlyProps) {
  return (
    <EuiDescriptionList
      listItems={[
        {
          title: ruleDetailsI18n.RISK_SCORE_FIELD_LABEL,
          description: <RiskScore riskScore={riskScore} />,
        },
      ]}
    />
  );
}
