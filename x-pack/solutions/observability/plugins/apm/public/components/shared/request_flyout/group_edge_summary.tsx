/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiPanel, EuiSpacer, EuiStat, EuiTitle } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { asInteger, asPercent, asTransactionRate } from '../../../../common/utils/formatters';
import { useChartsGridCss } from './chart_panel';
import type { GroupEdgeRowsSummary } from './use_group_edge_stats';

interface SummaryStat {
  id: string;
  title: string;
  value: string;
}

/**
 * Totals of the rows for the open direction. Search and paging do not change these.
 */
export function GroupEdgeSummaryStats({ summary }: { summary: GroupEdgeRowsSummary }) {
  const gridCss = useChartsGridCss();
  const stats: SummaryStat[] = [
    {
      id: 'serviceGroupEdgeSummaryCalls',
      title: i18n.translate('xpack.apm.serviceGroupEdgeFlyout.summaryCallsLabel', {
        defaultMessage: 'Calls',
      }),
      value: asInteger(summary.calls),
    },
    {
      id: 'serviceGroupEdgeSummaryServices',
      title: i18n.translate('xpack.apm.serviceGroupEdgeFlyout.summaryServicesLabel', {
        defaultMessage: 'Services',
      }),
      value: i18n.translate('xpack.apm.serviceGroupEdgeFlyout.summaryServicesValue', {
        defaultMessage: '{sources} → {targets}',
        values: { sources: summary.sourceCount, targets: summary.targetCount },
      }),
    },
    {
      id: 'serviceGroupEdgeSummaryThroughput',
      title: i18n.translate('xpack.apm.serviceGroupEdgeFlyout.summaryThroughputLabel', {
        defaultMessage: 'Throughput',
      }),
      value: asTransactionRate(summary.throughput),
    },
    {
      id: 'serviceGroupEdgeSummaryFailedRate',
      title: i18n.translate('xpack.apm.serviceGroupEdgeFlyout.summaryFailedRateLabel', {
        defaultMessage: 'Failed transaction rate',
      }),
      value: asPercent(summary.failureRate, 1),
    },
  ];

  return (
    <section data-test-subj="serviceGroupEdgeSummary">
      <EuiTitle size="xs">
        <h3>
          {i18n.translate('xpack.apm.serviceGroupEdgeFlyout.summaryTitle', {
            defaultMessage: 'Summary',
          })}
        </h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      <div css={gridCss}>
        {stats.map((stat) => (
          <EuiPanel
            key={stat.id}
            hasBorder
            hasShadow={false}
            paddingSize="m"
            data-test-subj={stat.id}
          >
            <EuiStat title={stat.value} titleSize="s" textAlign="center" description={stat.title} />
          </EuiPanel>
        ))}
      </div>
    </section>
  );
}
