/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import {
  type api_detection_engine_rule_monitoring_RuleExecutionStatus as RuleExecutionStatus,
  api_detection_engine_rule_monitoring_RuleExecutionStatusEnum as RuleExecutionStatusEnum,
} from '@kbn/security-solution-detection-common';
import { getEmptyTagValue } from '../../../../common/components/empty_value';
import { HealthTruncateText } from '../../../../common/components/health_truncate_text';
import { getCapitalizedStatusText, getStatusColor } from './utils';

interface RuleStatusBadgeProps {
  status: RuleExecutionStatus | null | undefined;
  message?: string;
  showTooltip?: boolean;
}

/**
 * Shows rule execution status
 * @param status - rule execution status
 */
const RuleStatusBadgeComponent = ({
  status,
  message,
  showTooltip = true,
}: RuleStatusBadgeProps) => {
  const isFailedStatus =
    status === RuleExecutionStatusEnum.failed ||
    status === RuleExecutionStatusEnum['partial failure'];
  const statusText = getCapitalizedStatusText(status);

  const statusTooltip = isFailedStatus && message ? message : statusText;
  const tooltipContent = showTooltip
    ? statusTooltip?.split('\n').map((line) => <p>{line}</p>)
    : null;

  const statusColor = getStatusColor(status);

  return (
    <HealthTruncateText
      tooltipContent={tooltipContent}
      healthColor={statusColor}
      dataTestSubj="ruleExecutionStatus"
    >
      {statusText ?? getEmptyTagValue()}
    </HealthTruncateText>
  );
};

export const RuleStatusBadge = React.memo(RuleStatusBadgeComponent);
RuleStatusBadge.displayName = 'RuleStatusBadge';
