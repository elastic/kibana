/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiHealth } from '@elastic/eui';

import type { api_detection_engine_rule_monitoring_RuleExecutionStatus as RuleExecutionStatus } from '@kbn/security-solution-detection-common';
import { getEmptyTagValue } from '../../../../../../common/components/empty_value';
import { RuleStatusBadge } from '../../../../../common/components/rule_execution_status';
import {
  getCapitalizedStatusText,
  getStatusColor,
} from '../../../../../common/components/rule_execution_status/utils';

const EMPTY_STATUS_TEXT = getEmptyTagValue();

interface ExecutionStatusIndicatorProps {
  status?: RuleExecutionStatus | null | undefined;
  showTooltip?: boolean;
}

const ExecutionStatusIndicatorComponent: React.FC<ExecutionStatusIndicatorProps> = ({
  status,
  showTooltip = false,
}) => {
  const statusText = getCapitalizedStatusText(status) ?? EMPTY_STATUS_TEXT;
  const statusColor = getStatusColor(status);

  return showTooltip ? (
    <RuleStatusBadge status={status} />
  ) : (
    <EuiHealth color={statusColor}>{statusText}</EuiHealth>
  );
};

export const ExecutionStatusIndicator = React.memo(ExecutionStatusIndicatorComponent);
ExecutionStatusIndicator.displayName = 'ExecutionStatusIndicator';
