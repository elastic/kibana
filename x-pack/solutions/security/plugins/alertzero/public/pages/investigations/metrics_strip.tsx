/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiPanel, EuiStat } from '@elastic/eui';
import type { InvestigationFacets } from '@kbn/agentic-investigations-plugin/common/investigations/investigation';
import { METRICS } from './translations';

export interface QueueMetric {
  id: 'open' | 'unassigned' | 'highAndCritical' | 'pendingProposals';
  label: string;
  value: number;
}

/**
 * The queue's summary tiles, read from the facets. Each facet is counted without its own filter,
 * so a tile shows what the rest of the filters leave, not only what the table lists.
 */
export const toQueueMetrics = (facets: InvestigationFacets): QueueMetric[] => [
  // In progress is open work too: a worker is on it.
  { id: 'open', label: METRICS.open, value: facets.status.open + facets.status.in_progress },
  { id: 'unassigned', label: METRICS.unassigned, value: facets.assignee.none ?? 0 },
  {
    id: 'highAndCritical',
    label: METRICS.highAndCritical,
    value: facets.severity.high + facets.severity.critical,
  },
  {
    id: 'pendingProposals',
    label: METRICS.pendingProposals,
    value: facets.has_pending_proposal.yes,
  },
];

/** A light strip of counts above the table. Renders nothing until the facets load. */
export const MetricsStrip: React.FC<{ facets?: InvestigationFacets }> = ({ facets }) => {
  if (!facets) {
    return null;
  }

  return (
    <EuiFlexGroup
      gutterSize="m"
      responsive={false}
      wrap
      role="group"
      aria-label={METRICS.ariaLabel}
      data-test-subj="alertzeroInvestigationsMetrics"
    >
      {toQueueMetrics(facets).map(({ id, label, value }) => (
        <EuiFlexItem key={id}>
          <EuiPanel hasBorder paddingSize="m">
            <EuiStat
              title={value}
              description={label}
              titleSize="s"
              data-test-subj={`alertzeroInvestigationsMetric-${id}`}
            />
          </EuiPanel>
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );
};
