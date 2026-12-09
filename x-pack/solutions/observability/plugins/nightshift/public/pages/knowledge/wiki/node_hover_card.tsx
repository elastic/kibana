/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { FormattedRelative } from '@kbn/i18n-react';
import { useQueryClient } from '@kbn/react-query';
import { confidenceOf, getConfidenceLabel, type ConfidenceLevel } from './confidence';
import { ConfidenceMeter } from './confidence_indicator';
import type { Breakdown } from './facets';
import type { EntryFilterActions } from './entry_filter';
import { EntryState } from './entry_state';
import { relationshipCount } from './relationships';
import type { KnowledgeGraph, KnowledgeNode, KnowledgeNodeKind } from './knowledge_graph';
import { getKindLabel, getKindSingularLabel } from './kind_labels';
import { KIND_ICONS, useKindColors } from './kind_style';
import { SourceLogos } from './sources';
import { investigationLabel, type InvestigationInfo } from './use_investigation_infos';

/** How long the pointer rests on a node before its card opens. */
export const HOVER_DELAY = 150;
const DESCRIPTION_LENGTH = 120;
const MAX_SOURCES = 4;

export interface HoverCardData {
  kind: KnowledgeNodeKind;
  kindLabel: string;
  title: string;
  level: ConfidenceLevel;
  levelLabel: string;
  updatedAt?: string;
  description?: string;
  /** Short facts: the owner, how much is related, where it was learned. */
  facts: string[];
  sources: string[];
}

const clamp = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

/**
 * What the hover card says about a node, from what is already in memory. A team is described by
 * what it owns: how many services, how sure we are about them, and the kinds of entries about them.
 */
export const buildHoverCard = (
  graph: KnowledgeGraph,
  node: KnowledgeNode,
  investigation?: InvestigationInfo
): HoverCardData => {
  const confidence = confidenceOf(node);
  const facts: string[] = [];

  if (node.kind === 'team') {
    const owned = graph.edges
      .filter((edge) => edge.kind === 'owns' && edge.source === node.id)
      .map((edge) => graph.byId.get(edge.target))
      .filter((service): service is KnowledgeNode => service !== undefined);
    const mix: Record<ConfidenceLevel, number> = { high: 0, medium: 0, low: 0 };
    for (const service of owned) {
      mix[confidenceOf(service).level] += 1;
    }
    facts.push(
      i18n.translate('xpack.nightshift.knowledge.hover.owns', {
        defaultMessage: 'Owns {count, plural, one {# service} other {# services}}',
        values: { count: owned.length },
      }),
      i18n.translate('xpack.nightshift.knowledge.hover.mix', {
        defaultMessage: 'High {high} · Medium {medium} · Low {low}',
        values: mix,
      })
    );
    const types = new Map<KnowledgeNodeKind, number>();
    for (const service of owned) {
      for (const id of graph.neighbours.get(service.id) ?? []) {
        const entry = graph.byId.get(id);
        if (entry && entry.kind !== 'team' && entry.kind !== 'service') {
          types.set(entry.kind, (types.get(entry.kind) ?? 0) + 1);
        }
      }
    }
    const top = [...types].sort((a, b) => b[1] - a[1]).slice(0, 3);
    if (top.length > 0) {
      facts.push(top.map(([kind, count]) => `${getKindLabel(kind)} ${count}`).join(' · '));
    }
  } else {
    if (node.kind === 'service') {
      const owner = graph.edges
        .filter((edge) => edge.kind === 'owns' && edge.target === node.id)
        .map((edge) => graph.byId.get(edge.source))
        .find((team): team is KnowledgeNode => team !== undefined);
      facts.push(
        owner
          ? i18n.translate('xpack.nightshift.knowledge.hover.ownedBy', {
              defaultMessage: 'Owned by {team}',
              values: { team: owner.label },
            })
          : i18n.translate('xpack.nightshift.knowledge.hover.noOwner', {
              defaultMessage: 'No owner yet',
            })
      );
    }
    const related = graph.neighbours.get(node.id)?.size ?? 0;
    if (related > 0) {
      facts.push(
        i18n.translate('xpack.nightshift.knowledge.hover.related', {
          defaultMessage: '{count, plural, one {# related entry} other {# related entries}}',
          values: { count: related },
        })
      );
    }
    if (node.foundIn?.[0]) {
      facts.push(
        i18n.translate('xpack.nightshift.knowledge.hover.foundIn', {
          defaultMessage: 'Found in {title}',
          values: { title: investigationLabel(investigation, node.foundIn[0]) },
        })
      );
    }
  }

  return {
    kind: node.kind,
    kindLabel: getKindSingularLabel(node.kind),
    title: node.label,
    level: confidence.level,
    levelLabel: getConfidenceLabel(confidence.level),
    updatedAt: node.updatedAt,
    description: node.description ? clamp(node.description, DESCRIPTION_LENGTH) : undefined,
    facts,
    sources: (node.sources ?? []).slice(0, MAX_SOURCES),
  };
};

/** The investigation info already in the cache; the card never makes a request of its own. */
const useCachedInvestigation = (id: string | undefined): InvestigationInfo | undefined => {
  const queryClient = useQueryClient();
  return id
    ? queryClient.getQueryData<InvestigationInfo>(['nightshift', 'wiki', 'investigation', id])
    : undefined;
};

/** A small card about a node on the map: what it is, how sure we are, a line about it. */
export const NodeHoverCard = ({
  graph,
  node,
  onShowRelationships,
  entryFilter,
}: {
  graph: KnowledgeGraph;
  node: KnowledgeNode;
  /** Opens the map around this entry. */
  onShowRelationships?: (node: KnowledgeNode) => void;
  /** One-click "filter by this entry". */
  entryFilter?: EntryFilterActions;
}) => {
  const relationships = relationshipCount(graph, node.id);
  const { euiTheme } = useEuiTheme();
  const colors = useKindColors();
  const data = buildHoverCard(graph, node, useCachedInvestigation(node.foundIn?.[0]));
  return (
    <div data-test-subj="nightshiftKnowledgeHoverCard">
      <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiIcon type={KIND_ICONS[data.kind]} color={colors[data.kind]} aria-hidden />
        </EuiFlexItem>
        <EuiFlexItem
          className={css`
            min-width: 0;
          `}
        >
          <EuiText size="xs" color="subdued">
            {data.kindLabel}
          </EuiText>
          <EuiText
            size="s"
            className={css`
              font-weight: ${euiTheme.font.weight.semiBold};
              display: -webkit-box;
              -webkit-line-clamp: 2;
              -webkit-box-orient: vertical;
              overflow: hidden;
            `}
            data-test-subj="nightshiftKnowledgeHoverCardTitle"
          >
            {node.state ? (
              <span
                className={css`
                  display: inline-flex;
                  vertical-align: middle;
                  margin-inline-end: ${euiTheme.size.xs};
                `}
              >
                <EntryState node={node} />
              </span>
            ) : null}
            {data.title}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiFlexGroup
        gutterSize="s"
        alignItems="center"
        responsive={false}
        wrap
        className={css`
          margin-block-start: ${euiTheme.size.xs};
        `}
      >
        <EuiFlexItem grow={false}>
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <ConfidenceMeter level={data.level} />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="xs">{data.levelLabel}</EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexItem>
        {data.updatedAt ? (
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              {i18n.translate('xpack.nightshift.knowledge.hover.updated', {
                defaultMessage: 'Updated',
              })}{' '}
              <FormattedRelative value={data.updatedAt} />
            </EuiText>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
      {data.description ? (
        <EuiText
          size="xs"
          color="subdued"
          className={css`
            margin-block-start: ${euiTheme.size.xs};
          `}
        >
          <p>{data.description}</p>
        </EuiText>
      ) : null}
      {data.facts.length > 0 ? (
        <EuiText
          size="xs"
          className={css`
            margin-block-start: ${euiTheme.size.xs};
          `}
        >
          {data.facts.map((fact) => (
            <div key={fact}>{fact}</div>
          ))}
        </EuiText>
      ) : null}
      <EuiFlexGroup
        gutterSize="s"
        alignItems="center"
        responsive={false}
        className={css`
          margin-block-start: ${euiTheme.size.xs};
        `}
      >
        <EuiFlexItem>
          {data.sources.length > 0 ? (
            <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued">
                  {i18n.translate('xpack.nightshift.knowledge.hover.sources', {
                    defaultMessage: 'Sources',
                  })}
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <SourceLogos sources={data.sources} size="s" />
              </EuiFlexItem>
            </EuiFlexGroup>
          ) : null}
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            {i18n.translate('xpack.nightshift.knowledge.hover.hint', {
              defaultMessage: 'Click to open',
            })}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
      {onShowRelationships || entryFilter ? (
        <EuiFlexGroup
          gutterSize="xs"
          responsive={false}
          wrap
          className={css`
            margin-block-start: ${euiTheme.size.xs};
          `}
        >
          {onShowRelationships ? (
            <EuiFlexItem grow={false}>
              <EuiToolTip
                content={
                  relationships === 0
                    ? i18n.translate('xpack.nightshift.knowledge.hover.noRelationships', {
                        defaultMessage: 'No relationships yet',
                      })
                    : undefined
                }
              >
                <EuiButtonEmpty
                  size="xs"
                  iconType="graphApp"
                  isDisabled={relationships === 0}
                  onClick={() => onShowRelationships(node)}
                  data-test-subj="nightshiftKnowledgeHoverRelationships"
                >
                  {i18n.translate('xpack.nightshift.knowledge.hover.showRelationships', {
                    defaultMessage: 'Show relationships',
                  })}
                </EuiButtonEmpty>
              </EuiToolTip>
            </EuiFlexItem>
          ) : null}
          {entryFilter ? (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                iconType="filter"
                color={entryFilter.isActive(node) ? 'primary' : 'text'}
                aria-pressed={entryFilter.isActive(node)}
                onClick={() => entryFilter.toggle(node)}
                data-test-subj="nightshiftKnowledgeHoverFilter"
              >
                {i18n.translate('xpack.nightshift.knowledge.hover.filterByThis', {
                  defaultMessage: 'Filter by this',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
      ) : null}
    </div>
  );
};

export interface GroupHoverData {
  label: string;
  /** What the group is: "Type", "Team"… */
  dimensionLabel: string;
  icon?: IconType;
  color?: string;
  count: number;
  percent: number;
  breakdown: Pick<Breakdown, 'high' | 'medium' | 'low'>;
  /** The first few entries in the group. */
  top: string[];
}

/** The same card as a map node's, for a group of entries: its size, how sure we are, the top few. */
export const GroupHoverCard = ({ data }: { data: GroupHoverData }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <div data-test-subj="nightshiftKnowledgeHoverCard">
      <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
        {data.icon ? (
          <EuiFlexItem grow={false}>
            <EuiIcon type={data.icon} color={data.color} aria-hidden />
          </EuiFlexItem>
        ) : null}
        <EuiFlexItem
          className={css`
            min-width: 0;
          `}
        >
          <EuiText size="xs" color="subdued">
            {data.dimensionLabel}
          </EuiText>
          <EuiText
            size="s"
            className={css`
              font-weight: ${euiTheme.font.weight.semiBold};
            `}
            data-test-subj="nightshiftKnowledgeHoverCardTitle"
          >
            {data.label}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiText
        size="xs"
        className={css`
          margin-block-start: ${euiTheme.size.xs};
        `}
      >
        <div>
          {i18n.translate('xpack.nightshift.knowledge.hover.groupCount', {
            defaultMessage: '{count, plural, one {# entry} other {# entries}} · {percent}%',
            values: { count: data.count, percent: data.percent },
          })}
        </div>
        <div>
          {i18n.translate('xpack.nightshift.knowledge.hover.mix', {
            defaultMessage: 'High {high} · Medium {medium} · Low {low}',
            values: data.breakdown,
          })}
        </div>
      </EuiText>
      {data.top.length > 0 ? (
        <EuiText
          size="xs"
          color="subdued"
          className={css`
            margin-block-start: ${euiTheme.size.xs};
          `}
        >
          {data.top.slice(0, 3).map((title) => (
            <div
              key={title}
              className={css`
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
              `}
            >
              {title}
            </div>
          ))}
        </EuiText>
      ) : null}
    </div>
  );
};
