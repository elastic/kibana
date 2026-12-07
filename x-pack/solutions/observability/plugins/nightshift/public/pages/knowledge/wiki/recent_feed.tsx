/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiLink, EuiText, EuiTitle, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { FormattedRelative } from '@kbn/i18n-react';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { teamNodeId, type KnowledgeGraph, type KnowledgeNodeKind } from './knowledge_graph';
import { getKindSingularLabel } from './kind_labels';
import { useKindColors } from './kind_style';
import { useInvestigationUrl } from './details_panel';

const MAX_ENTRIES = 12;

export interface RecentEntry {
  key: string;
  at: string;
  nodeId: string;
  kind: KnowledgeNodeKind;
  title: string;
  /** What changed, when it is more than "the page was written". */
  change?: string;
  by?: string;
  conversationId?: string;
}

/** Wiki writes and ownership changes, newest first. */
export const buildRecent = (graph: KnowledgeGraph, teams: Team[]): RecentEntry[] => {
  const entries: RecentEntry[] = [];
  for (const node of graph.nodes) {
    if (node.updatedAt) {
      entries.push({
        key: `page:${node.id}`,
        at: node.updatedAt,
        nodeId: node.id,
        kind: node.kind,
        title: node.label,
        conversationId: node.conversationId,
      });
    }
  }
  for (const team of teams) {
    if (!graph.byId.has(teamNodeId(team.slug))) {
      continue;
    }
    team.history.forEach((entry, index) => {
      entries.push({
        key: `history:${team.slug}:${index}`,
        at: entry.at,
        nodeId: teamNodeId(team.slug),
        kind: 'team',
        title: team.name,
        change: entry.change,
        by: entry.by,
      });
    });
  }
  return entries.sort((a, b) => b.at.localeCompare(a.at)).slice(0, MAX_ENTRIES);
};

export const RecentFeed = ({
  graph,
  teams,
  onSelect,
}: {
  graph: KnowledgeGraph;
  teams: Team[];
  onSelect: (id: string) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const colors = useKindColors();
  const investigationUrl = useInvestigationUrl();
  const entries = useMemo(() => buildRecent(graph, teams), [graph, teams]);

  return (
    <div data-test-subj="nightshiftKnowledgeRecent">
      <EuiTitle size="xxs">
        <h3>
          {i18n.translate('xpack.nightshift.knowledge.recent.title', {
            defaultMessage: 'Recently discovered',
          })}
        </h3>
      </EuiTitle>
      <ol
        className={css`
          margin-block-start: ${euiTheme.size.s};
          border-inline-start: 2px solid ${euiTheme.colors.borderBaseSubdued};
          padding-inline-start: ${euiTheme.size.m};
        `}
      >
        {entries.map((entry) => (
          <li
            key={entry.key}
            className={css`
              position: relative;
              padding: ${euiTheme.size.xs} 0;
              &::before {
                content: '';
                position: absolute;
                inset-inline-start: calc(-${euiTheme.size.m} - 6px);
                inset-block-start: 10px;
                inline-size: 10px;
                block-size: 10px;
                border-radius: 50%;
                background: ${colors[entry.kind]};
                border: 2px solid ${euiTheme.colors.backgroundBasePlain};
              }
            `}
          >
            <EuiFlexGroup gutterSize="s" alignItems="baseline" responsive={false} wrap>
              <EuiFlexItem grow={false}>
                <EuiLink onClick={() => onSelect(entry.nodeId)}>{entry.title}</EuiLink>
              </EuiFlexItem>
              <EuiFlexItem
                className={css`
                  min-width: 0;
                `}
              >
                <EuiText size="xs" color="subdued">
                  {entry.change
                    ? i18n.translate('xpack.nightshift.knowledge.recent.change', {
                        defaultMessage: '{change} · by {by}',
                        values: { change: entry.change, by: entry.by ?? '' },
                      })
                    : null}
                  {!entry.change && entry.conversationId ? (
                    <EuiLink href={investigationUrl(entry.conversationId)}>
                      {i18n.translate('xpack.nightshift.knowledge.recent.fromInvestigation', {
                        defaultMessage: 'learned in an investigation',
                      })}
                    </EuiLink>
                  ) : null}
                  {!entry.change && !entry.conversationId ? (
                    <>{getKindSingularLabel(entry.kind).toLowerCase()}</>
                  ) : null}
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued">
                  <FormattedRelative value={entry.at} />
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          </li>
        ))}
      </ol>
    </div>
  );
};
