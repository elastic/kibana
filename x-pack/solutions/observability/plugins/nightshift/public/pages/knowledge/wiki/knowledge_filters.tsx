/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFilterGroup, EuiIcon } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FilterPopover } from '../../../components/ui/filter_popover';
import type { Certainty, KnowledgeNode, KnowledgeNodeKind } from './knowledge_graph';
import { getKindLabel } from './kind_labels';
import { KIND_ICONS, useKindColors } from './kind_style';

export const CERTAINTIES: readonly Certainty[] = ['confirmed', 'unconfirmed', 'learned'];

export const getCertaintyLabel = (certainty: Certainty): string => {
  switch (certainty) {
    case 'confirmed':
      return i18n.translate('xpack.nightshift.knowledge.status.confirmed', {
        defaultMessage: 'Confirmed',
      });
    case 'unconfirmed':
      return i18n.translate('xpack.nightshift.knowledge.status.unconfirmed', {
        defaultMessage: 'Not confirmed',
      });
    case 'learned':
      return i18n.translate('xpack.nightshift.knowledge.status.learned', {
        defaultMessage: 'Learned',
      });
  }
};

/** Teams and services lead, then the rest by how much of each there is. */
export const orderKinds = (nodes: KnowledgeNode[]): KnowledgeNodeKind[] => {
  const counts = new Map<KnowledgeNodeKind, number>();
  for (const node of nodes) {
    counts.set(node.kind, (counts.get(node.kind) ?? 0) + 1);
  }
  const rank = (kind: KnowledgeNodeKind) => (kind === 'team' ? 0 : kind === 'service' ? 1 : 2);
  return [...counts.keys()].sort(
    (a, b) => rank(a) - rank(b) || (counts.get(b) ?? 0) - (counts.get(a) ?? 0)
  );
};

const countBy = <Value extends string>(values: Value[]): Record<Value, number> => {
  const counts = {} as Record<Value, number>;
  for (const value of values) {
    counts[value] = (counts[value] ?? 0) + 1;
  }
  return counts;
};

/**
 * Type and status filters. Each one counts within the other, so the numbers say what you would get
 * by ticking an option.
 */
export const KnowledgeFilters = ({
  nodes,
  kinds,
  statuses,
  onKindsChange,
  onStatusesChange,
}: {
  nodes: KnowledgeNode[];
  kinds: KnowledgeNodeKind[];
  statuses: Certainty[];
  onKindsChange: (kinds: KnowledgeNodeKind[]) => void;
  onStatusesChange: (statuses: Certainty[]) => void;
}) => {
  const colors = useKindColors();
  const byStatus = statuses.length
    ? nodes.filter((node) => statuses.includes(node.certainty))
    : nodes;
  const byKind = kinds.length ? nodes.filter((node) => kinds.includes(node.kind)) : nodes;
  const kindOptions = orderKinds(nodes);
  const kindCounts = countBy(byStatus.map((node) => node.kind));
  const statusCounts = countBy(byKind.map((node) => node.certainty));
  for (const kind of kindOptions) {
    kindCounts[kind] = kindCounts[kind] ?? 0;
  }
  for (const status of CERTAINTIES) {
    statusCounts[status] = statusCounts[status] ?? 0;
  }

  return (
    <EuiFilterGroup compressed>
      <FilterPopover<KnowledgeNodeKind>
        label={i18n.translate('xpack.nightshift.knowledge.filter.type', {
          defaultMessage: 'Type',
        })}
        options={kindOptions}
        selected={kinds}
        counts={kindCounts}
        getLabel={getKindLabel}
        getPrepend={(kind) => <EuiIcon type={KIND_ICONS[kind]} color={colors[kind]} aria-hidden />}
        onChange={onKindsChange}
        testSubject="nightshiftKnowledgeType"
      />
      <FilterPopover<Certainty>
        label={i18n.translate('xpack.nightshift.knowledge.filter.status', {
          defaultMessage: 'Status',
        })}
        options={CERTAINTIES}
        selected={statuses}
        counts={statusCounts}
        getLabel={getCertaintyLabel}
        onChange={onStatusesChange}
        testSubject="nightshiftKnowledgeStatus"
      />
    </EuiFilterGroup>
  );
};
