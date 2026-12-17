/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { css } from '@emotion/react';
import { DistributionBar } from '@kbn/security-solution-distribution-bar';
import { RISK_SEVERITY_COLOUR, SEVERITY_UI_SORT_ORDER } from '../../../common/utils';

const BAR_WIDTH = 144;
// Highest risk first.
const LEVELS_HIGHEST_FIRST = [...SEVERITY_UI_SORT_ORDER].reverse();

interface RiskDistributionBarProps {
  byLevel: Readonly<Record<string, number>>;
  onPartClick: (level: string) => void;
}

export const RiskDistributionBar: React.FC<RiskDistributionBarProps> = ({
  byLevel,
  onPartClick,
}) => {
  const stats = useMemo(
    () =>
      LEVELS_HIGHEST_FIRST.filter((level) => (byLevel[level] ?? 0) > 0).map((level) => ({
        key: level,
        count: byLevel[level],
        color: RISK_SEVERITY_COLOUR[level as keyof typeof RISK_SEVERITY_COLOUR],
        filter: () => onPartClick(level),
      })),
    [byLevel, onPartClick]
  );

  return (
    <div
      css={css`
        width: ${BAR_WIDTH}px;
      `}
    >
      <DistributionBar
        stats={stats}
        hideLastTooltip
        isLabelInteractive={false}
      />
    </div>
  );
};
