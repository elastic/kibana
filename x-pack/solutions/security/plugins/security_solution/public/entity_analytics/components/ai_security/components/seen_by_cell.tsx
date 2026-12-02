/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem } from '@elastic/eui';
import type { AgentInventoryRow } from '../types';
import { SourceBadge } from './source_badge';
import type { SourceKey } from './source_badge_config';
import { getSourceKey } from './source_badge_config';

/** The sources that saw an agent, as integration badges. `showName` off leaves the icon with the name in a tooltip. */
export const AgentSources = ({
  dataSources,
  showName = true,
}: {
  dataSources: readonly string[];
  showName?: boolean;
}) => {
  const sources = Array.from(
    new Set(dataSources.map(getSourceKey).filter((key): key is SourceKey => key !== undefined))
  );
  if (sources.length === 0) return <>{'-'}</>;
  return (
    <EuiFlexGroup
      gutterSize="xs"
      responsive={false}
      wrap={showName}
      data-test-subj="aiAgentsSeenBy"
    >
      {sources.map((source) => (
        <EuiFlexItem grow={false} key={source}>
          <SourceBadge source={source} showName={showName} />
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );
};

/** The Seen by column: each source as its integration icon and name. They wrap if the column is narrow. */
export const SeenByCell = ({ row }: { row: AgentInventoryRow }) => (
  <AgentSources dataSources={row.dataSources} />
);
