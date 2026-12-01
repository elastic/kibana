/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiFlexGroup, EuiFlexItem, EuiToolTip } from '@elastic/eui';
import type { AgentInventoryRow } from '../types';
import {
  SEEN_BY_CLAUDE_CODE,
  SEEN_BY_DEFEND,
  SEEN_BY_LINKED_TOOLTIP,
  SEEN_BY_OSQUERY,
} from '../translations';

const getSourceLabel = (dataSource: string): string => {
  if (dataSource.startsWith('endpoint')) return SEEN_BY_DEFEND;
  if (dataSource.startsWith('osquery')) return SEEN_BY_OSQUERY;
  if (dataSource.startsWith('claude_code')) return SEEN_BY_CLAUDE_CODE;
  return dataSource;
};

/** The sources that saw this install. A linked pair shows both, with a tooltip saying why. */
export const SeenByCell = ({ row }: { row: AgentInventoryRow }) => {
  const labels = Array.from(new Set(row.dataSources.map(getSourceLabel)));
  const cell = (
    <EuiFlexGroup gutterSize="xs" responsive={false} wrap={true} data-test-subj="aiAgentsSeenBy">
      {labels.map((label) => (
        <EuiFlexItem grow={false} key={label}>
          <EuiBadge color="hollow" iconType={row.linkedAgents?.length ? 'link' : undefined}>
            {label}
          </EuiBadge>
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );
  return row.linkedAgents?.length ? (
    <EuiToolTip content={SEEN_BY_LINKED_TOOLTIP}>{cell}</EuiToolTip>
  ) : (
    cell
  );
};
