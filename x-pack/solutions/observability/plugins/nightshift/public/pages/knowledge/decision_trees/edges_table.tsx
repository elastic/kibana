/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiBasicTable, type EuiBasicTableColumn } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedNumber } from '@kbn/i18n-react';
import {
  decisionEdgeKey,
  type DecisionEdgeView,
  type DecisionTreeCounts,
} from '@kbn/nightshift-decision-trees';
import { edgeCountsByKey } from './edge_counts';

interface EdgesTableProps {
  edges: DecisionEdgeView[];
  counts?: DecisionTreeCounts;
}

interface EdgeRow extends DecisionEdgeView {
  visit_count: number;
  reinforced_count: number;
}

export function EdgesTable({ edges, counts }: EdgesTableProps) {
  const rows = useMemo<EdgeRow[]>(() => {
    const countsByKey = edgeCountsByKey(counts);
    return edges.map((edge) => {
      const edgeCounts = countsByKey.get(decisionEdgeKey(edge));
      return {
        ...edge,
        visit_count: edgeCounts?.visit_count ?? 0,
        reinforced_count: edgeCounts?.reinforced_count ?? 0,
      };
    });
  }, [edges, counts]);

  const columns: Array<EuiBasicTableColumn<EdgeRow>> = [
    {
      field: 'source_node_id',
      name: i18n.translate('xpack.nightshift.knowledge.decisionTrees.edges.source', {
        defaultMessage: 'Source',
      }),
      width: '90px',
      render: (nodeId: string) => <code>{nodeId}</code>,
    },
    {
      field: 'target_node_id',
      name: i18n.translate('xpack.nightshift.knowledge.decisionTrees.edges.target', {
        defaultMessage: 'Target',
      }),
      width: '90px',
      render: (nodeId: string) => <code>{nodeId}</code>,
    },
    {
      field: 'condition',
      name: i18n.translate('xpack.nightshift.knowledge.decisionTrees.edges.condition', {
        defaultMessage: 'Condition',
      }),
    },
    {
      field: 'visit_count',
      name: i18n.translate('xpack.nightshift.knowledge.decisionTrees.edges.visits', {
        defaultMessage: 'Visits',
      }),
      width: '90px',
      dataType: 'number',
      render: (visitCount: number) => <FormattedNumber value={visitCount} />,
    },
    {
      field: 'reinforced_count',
      name: i18n.translate('xpack.nightshift.knowledge.decisionTrees.edges.reinforced', {
        defaultMessage: 'Reinforced',
      }),
      width: '100px',
      dataType: 'number',
      // Reinforced counts are floats; show at most two decimals.
      render: (reinforcedCount: number) => (
        <FormattedNumber value={reinforcedCount} maximumFractionDigits={2} />
      ),
    },
  ];

  return (
    <EuiBasicTable
      items={rows}
      columns={columns}
      tableLayout="auto"
      tableCaption={i18n.translate('xpack.nightshift.knowledge.decisionTrees.edges.tableCaption', {
        defaultMessage: 'Decision tree edges',
      })}
      data-test-subj="nightshiftDecisionTreeEdgesTable"
    />
  );
}
