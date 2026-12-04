/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { upperFirst } from 'lodash/fp';
import { EuiHealth, EuiToolTip } from '@elastic/eui';
import type { Severity } from '@kbn/securitysolution-io-ts-alerting-types';
import { DETECTION_BADGE_TOOLTIP } from '../translations';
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

/** The most severe open detection of an agent: its rule name as plain text, with a severity dot. */
export const TopDetectionBadge = ({
  rule,
  severity,
  alerts,
  'data-test-subj': dataTestSubj = 'aiAgentsTableTopDetection',
}: {
  readonly rule: string;
  readonly severity?: string;
  readonly alerts: number;
  readonly 'data-test-subj'?: string;
}) => {
  const colors = useRiskSeverityColors();
  const key = severity?.toLowerCase() as Severity | undefined;
  return (
    <EuiToolTip content={DETECTION_BADGE_TOOLTIP(rule, upperFirst(severity ?? 'unknown'), alerts)}>
      <EuiHealth
        color={(key && colors[key]) || 'subdued'}
        textSize="xs"
        tabIndex={0}
        css={{ minWidth: 0, maxWidth: '100%', alignItems: 'flex-start' }}
        data-test-subj={dataTestSubj}
      >
        {/* The rule name wraps, to two lines or more, and is whole in the tooltip. */}
        <span css={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
          {getShortRuleName(rule)}
        </span>
      </EuiHealth>
    </EuiToolTip>
  );
};
