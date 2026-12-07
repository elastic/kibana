/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFacetButton, EuiFilterGroup, EuiIcon, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { FilterPopover } from '../../../components/ui/filter_popover';
import type { Certainty, KnowledgeNode, KnowledgeNodeKind } from './knowledge_graph';
import { getKindLabel } from './kind_labels';
import { KIND_ICONS, useKindColors } from './kind_style';
import {
  CONFIDENCE_LEVELS,
  confidenceOf,
  getConfidenceLabel,
  type ConfidenceLevel,
} from './confidence';
import { ConfidenceMeter } from './confidence_indicator';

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

export const countBy = <Value extends string>(values: Value[]): Record<Value, number> => {
  const counts = {} as Record<Value, number>;
  for (const value of values) {
    counts[value] = (counts[value] ?? 0) + 1;
  }
  return counts;
};

/**
 * Type and confidence filters. Each one counts within the other, so the numbers say what you would
 * get by ticking an option.
 */
export const KnowledgeFilters = ({
  nodes,
  kinds,
  levels,
  onKindsChange,
  onLevelsChange,
  children,
}: {
  nodes: KnowledgeNode[];
  kinds: KnowledgeNodeKind[];
  levels: ConfidenceLevel[];
  onKindsChange: (kinds: KnowledgeNodeKind[]) => void;
  onLevelsChange: (levels: ConfidenceLevel[]) => void;
  /** More filters in the same group, e.g. Team. */
  children?: React.ReactNode;
}) => {
  const colors = useKindColors();
  const byLevel = levels.length
    ? nodes.filter((node) => levels.includes(confidenceOf(node).level))
    : nodes;
  const byKind = kinds.length ? nodes.filter((node) => kinds.includes(node.kind)) : nodes;
  const kindOptions = orderKinds(nodes);
  const kindCounts = countBy(byLevel.map((node) => node.kind));
  const levelCounts = countBy(byKind.map((node) => confidenceOf(node).level));
  for (const kind of kindOptions) {
    kindCounts[kind] = kindCounts[kind] ?? 0;
  }
  for (const level of CONFIDENCE_LEVELS) {
    levelCounts[level] = levelCounts[level] ?? 0;
  }

  return (
    <EuiFilterGroup compressed>
      {children}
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
      <FilterPopover<ConfidenceLevel>
        label={i18n.translate('xpack.nightshift.knowledge.filter.confidence', {
          defaultMessage: 'Confidence',
        })}
        options={CONFIDENCE_LEVELS}
        selected={levels}
        counts={levelCounts}
        getLabel={getConfidenceLabel}
        getPrepend={(level) => <ConfidenceMeter level={level} />}
        onChange={onLevelsChange}
        testSubject="nightshiftKnowledgeConfidence"
      />
    </EuiFilterGroup>
  );
};

/**
 * One chip per type with how many entries of it the search and other filters leave. Clicking a
 * chip toggles that type in the Type filter.
 */
export const TypeChips = ({
  nodes,
  kinds,
  onToggle,
}: {
  nodes: KnowledgeNode[];
  kinds: KnowledgeNodeKind[];
  onToggle: (kind: KnowledgeNodeKind) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const colors = useKindColors();
  const counts = countBy(nodes.map((node) => node.kind));
  const options = orderKinds(nodes);
  for (const kind of kinds) {
    if (!options.includes(kind)) {
      options.push(kind);
    }
  }
  return (
    <div
      role="group"
      aria-label={i18n.translate('xpack.nightshift.knowledge.chips.label', {
        defaultMessage: 'Types',
      })}
      data-test-subj="nightshiftKnowledgeTypeChips"
      className={css`
        display: flex;
        flex-wrap: wrap;
        gap: ${euiTheme.size.xs} ${euiTheme.size.m};
      `}
    >
      {options.map((kind) => (
        <EuiFacetButton
          key={kind}
          size="s"
          quantity={counts[kind] ?? 0}
          isSelected={kinds.includes(kind)}
          icon={<EuiIcon type={KIND_ICONS[kind]} color={colors[kind]} aria-hidden />}
          onClick={() => onToggle(kind)}
          aria-pressed={kinds.includes(kind)}
          data-test-subj={`nightshiftKnowledgeTypeChip-${kind}`}
        >
          {getKindLabel(kind)}
        </EuiFacetButton>
      ))}
    </div>
  );
};
