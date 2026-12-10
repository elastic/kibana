/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { upperFirst } from 'lodash/fp';
import { EuiHealth } from '@elastic/eui';
import type { Severity } from '@kbn/securitysolution-io-ts-alerting-types';
import { useRiskSeverityColors } from '../../../../common/utils/risk_color_palette';

/** The telemetry rules all start with this, which crowds a cell. The full name is the tooltip. */
const RULE_NAME_PREFIX = 'Claude Code Telemetry: ';
export const getShortRuleName = (name: string): string =>
  name.startsWith(RULE_NAME_PREFIX) ? name.slice(RULE_NAME_PREFIX.length) : name;

/** The severity as a small dot in the colour the rest of the product uses, and its name in plain text. */
export const DetectionSeverityBadge = ({
  severity,
  'data-test-subj': dataTestSubj = 'aiSecurityDetectionSeverity',
}: {
  readonly severity?: string;
  readonly 'data-test-subj'?: string;
}) => {
  const colors = useRiskSeverityColors();
  const key = severity?.toLowerCase() as Severity | undefined;
  return (
    <EuiHealth
      color={(key && colors[key]) || 'subdued'}
      textSize="xs"
      css={{ flexShrink: 0 }}
      data-test-subj={dataTestSubj}
    >
      {upperFirst(severity ?? 'unknown')}
    </EuiHealth>
  );
};
