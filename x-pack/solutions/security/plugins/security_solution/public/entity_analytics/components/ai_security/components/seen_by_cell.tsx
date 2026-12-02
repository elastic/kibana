/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import type { AgentInventoryRow } from '../types';
import { SEEN_BY_CLAUDE_CODE, SEEN_BY_DEFEND, SEEN_BY_OSQUERY } from '../translations';

const getSourceLabel = (dataSource: string): string => {
  if (dataSource.startsWith('endpoint')) return SEEN_BY_DEFEND;
  if (dataSource.startsWith('osquery')) return SEEN_BY_OSQUERY;
  if (dataSource.startsWith('claude_code')) return SEEN_BY_CLAUDE_CODE;
  return dataSource;
};

/** The sources that saw the agent: Defend, the vendor's telemetry, or both on one row. */
export const SeenByCell = ({ row }: { row: AgentInventoryRow }) => {
  const labels = Array.from(new Set(row.dataSources.map(getSourceLabel)));
  return (
    <EuiFlexGroup gutterSize="xs" responsive={false} wrap={true} data-test-subj="aiAgentsSeenBy">
      {labels.map((label) => (
        <EuiFlexItem grow={false} key={label}>
          <EuiBadge color="hollow">{label}</EuiBadge>
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );
};
