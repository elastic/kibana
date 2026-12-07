/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiPanel,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { nameKey, serviceNodeId, type KnowledgeGraph, type KnowledgeNode } from './knowledge_graph';
import { getKindSingularLabel } from './kind_labels';
import { KIND_ICONS, useKindColors } from './kind_style';
import { ConfidenceIndicator } from './confidence_indicator';
import { RUNBOOK_KINDS } from './facets';

/** Services shown before "Show all". */
const PAGE = 30;

export interface ServiceGroup {
  service: KnowledgeNode;
  entries: KnowledgeNode[];
  hasRunbook: boolean;
}

/**
 * A team's knowledge by service: each service it owns with what is written about it, and the gaps.
 * Only entries in `visible` (the current results) are listed.
 */
export const groupByService = (
  graph: KnowledgeGraph,
  team: Team,
  visible: Set<string>
): { groups: ServiceGroup[]; other: KnowledgeNode[] } => {
  const serviceIds = new Set(team.services.map((owned) => serviceNodeId(owned.name)));
  const grouped = new Set<string>();
  const groups: ServiceGroup[] = [];
  for (const id of serviceIds) {
    const service = graph.byId.get(id);
    if (!service || !visible.has(id)) {
      continue;
    }
    const linked = [...(graph.neighbours.get(id) ?? [])]
      .map((neighbour) => graph.byId.get(neighbour))
      .filter(
        (node): node is KnowledgeNode =>
          node !== undefined && node.kind !== 'team' && node.kind !== 'service'
      );
    const entries = linked.filter((node) => visible.has(node.id));
    entries.forEach((node) => grouped.add(node.id));
    groups.push({
      service,
      entries,
      hasRunbook: linked.some((node) => RUNBOOK_KINDS.has(node.kind)),
    });
  }
  groups.sort(
    (a, b) =>
      b.entries.length - a.entries.length ||
      b.service.investigations - a.service.investigations ||
      nameKey(a.service.label).localeCompare(nameKey(b.service.label))
  );
  const other = [...visible]
    .map((id) => graph.byId.get(id))
    .filter(
      (node): node is KnowledgeNode =>
        node !== undefined &&
        node.kind !== 'team' &&
        node.kind !== 'service' &&
        !grouped.has(node.id)
    );
  return { groups, other };
};

const EntryRow = ({
  node,
  onOpen,
}: {
  node: KnowledgeNode;
  onOpen: (node: KnowledgeNode) => void;
}) => {
  const colors = useKindColors();
  return (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiIcon type={KIND_ICONS[node.kind]} color={colors[node.kind]} aria-hidden />
      </EuiFlexItem>
      <EuiFlexItem
        className={css`
          min-width: 0;
        `}
      >
        <EuiLink
          onClick={() => onOpen(node)}
          className={css`
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            display: block;
          `}
          data-test-subj={`nightshiftKnowledgeGroupedEntry-${node.id}`}
        >
          {node.label}
        </EuiLink>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiText size="xs" color="subdued">
          {getKindSingularLabel(node.kind)}
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem
        grow={false}
        className={css`
          inline-size: 96px;
        `}
      >
        <ConfidenceIndicator node={node} />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

/** The list for one team: its services, each with its knowledge underneath and its gaps. */
export const TeamGroupedList = ({
  graph,
  team,
  nodes,
  onOpen,
  onAskMessage,
}: {
  graph: KnowledgeGraph;
  team: Team;
  nodes: KnowledgeNode[];
  onOpen: (node: KnowledgeNode) => void;
  onAskMessage?: (message: string) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const colors = useKindColors();
  const [showAll, setShowAll] = useState(false);
  const { groups, other } = useMemo(
    () => groupByService(graph, team, new Set(nodes.map((node) => node.id))),
    [graph, team, nodes]
  );
  const shown = showAll ? groups : groups.slice(0, PAGE);

  return (
    <div data-test-subj="nightshiftKnowledgeTeamGrouped">
      {shown.map(({ service, entries, hasRunbook }) => (
        <EuiPanel
          key={service.id}
          hasBorder
          hasShadow={false}
          paddingSize="s"
          className={css`
            margin-block-end: ${euiTheme.size.s};
          `}
          data-test-subj={`nightshiftKnowledgeServiceGroup-${service.id}`}
        >
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiIcon type={KIND_ICONS.service} color={colors.service} aria-hidden />
            </EuiFlexItem>
            <EuiFlexItem>
              <EuiText size="s">
                <EuiLink onClick={() => onOpen(service)}>
                  <strong>{service.label}</strong>
                </EuiLink>
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                {i18n.translate('xpack.nightshift.knowledge.grouped.entries', {
                  defaultMessage:
                    '{count, plural, =0 {Nothing written} one {# entry} other {# entries}}',
                  values: { count: entries.length },
                })}
              </EuiText>
            </EuiFlexItem>
            <EuiFlexItem
              grow={false}
              className={css`
                inline-size: 96px;
              `}
            >
              <ConfidenceIndicator node={service} />
            </EuiFlexItem>
          </EuiFlexGroup>
          <div
            className={css`
              padding-inline-start: ${euiTheme.size.l};
              margin-block-start: ${entries.length > 0 || !hasRunbook ? euiTheme.size.xs : 0};
            `}
          >
            {entries.map((node) => (
              <EntryRow key={node.id} node={node} onOpen={onOpen} />
            ))}
            {!hasRunbook ? (
              <EuiText size="xs" color="subdued" data-test-subj="nightshiftKnowledgeGapRunbook">
                <EuiIcon type="alert" size="s" color="warning" aria-hidden />{' '}
                {i18n.translate('xpack.nightshift.knowledge.grouped.noRunbook', {
                  defaultMessage: 'No runbook yet',
                })}
                {onAskMessage ? (
                  <>
                    {' · '}
                    <EuiLink
                      onClick={() =>
                        onAskMessage(
                          i18n.translate('xpack.nightshift.knowledge.grouped.noRunbookAsk', {
                            defaultMessage:
                              'Write a runbook for the service "{service}" (owned by {team}), based on what past investigations found.',
                            values: { service: service.label, team: team.name },
                          })
                        )
                      }
                    >
                      {i18n.translate('xpack.nightshift.knowledge.grouped.ask', {
                        defaultMessage: 'Ask Nightshift',
                      })}
                    </EuiLink>
                  </>
                ) : null}
              </EuiText>
            ) : null}
          </div>
        </EuiPanel>
      ))}
      {groups.length > PAGE ? (
        <EuiButtonEmpty size="s" onClick={() => setShowAll((value) => !value)}>
          {showAll
            ? i18n.translate('xpack.nightshift.knowledge.grouped.fewer', {
                defaultMessage: 'Show fewer services',
              })
            : i18n.translate('xpack.nightshift.knowledge.grouped.all', {
                defaultMessage: 'Show all {count} services',
                values: { count: groups.length },
              })}
        </EuiButtonEmpty>
      ) : null}
      {other.length > 0 ? (
        <EuiPanel hasBorder hasShadow={false} paddingSize="s">
          <EuiText size="s">
            <strong>
              {i18n.translate('xpack.nightshift.knowledge.grouped.other', {
                defaultMessage: 'More about {team}',
                values: { team: team.name },
              })}
            </strong>
          </EuiText>
          <div
            className={css`
              padding-inline-start: ${euiTheme.size.l};
              margin-block-start: ${euiTheme.size.xs};
            `}
          >
            {other.map((node) => (
              <EntryRow key={node.id} node={node} onOpen={onOpen} />
            ))}
          </div>
        </EuiPanel>
      ) : null}
    </div>
  );
};
