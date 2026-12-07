/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiDescriptionList } from '@elastic/eui';

import type { Threshold as ThresholdType } from '@kbn/security-solution-detection-common';
import * as ruleDetailsI18n from '../../../../translations';
import { Threshold } from '../../../../rule_definition_section';

interface ThresholdReadOnlyProps {
  threshold: ThresholdType;
}

export function ThresholdReadOnly({ threshold }: ThresholdReadOnlyProps) {
  return (
    <EuiDescriptionList
      listItems={[
        {
          title: ruleDetailsI18n.THRESHOLD_FIELD_LABEL,
          description: <Threshold threshold={threshold} />,
        },
      ]}
    />
  );
}
