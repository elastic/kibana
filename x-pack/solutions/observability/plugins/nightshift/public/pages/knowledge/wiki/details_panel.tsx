/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { useKibana } from '../../../hooks/use_kibana';
import { getKindLabel, getKindSingularLabel } from './kind_labels';
import { type KnowledgeGraph, type KnowledgeNode, type KnowledgeNodeKind } from './knowledge_graph';
import { KIND_ICONS, useKindColors } from './kind_style';

const MAX_RESULTS = 40;

const CONFIRMED = i18n.translate('xpack.nightshift.knowledge.details.confirmed', {
  defaultMessage: 'Confirmed',
});
const LEARNED = i18n.translate('xpack.nightshift.knowledge.details.learned', {
  defaultMessage: 'Learned',
});
const NOT_CONFIRMED = i18n.translate('xpack.nightshift.knowledge.details.notConfirmed', {
  defaultMessage: 'Not confirmed',
});

export const useInvestigationUrl = () => {
  const { application } = useKibana().services;
  return (id: string) =>
    application.getUrlForApp(NIGHTSHIFT_APP_ID, {
      path: `/investigations?investigationId=${encodeURIComponent(id)}&rangeFrom=now-90d`,
    });
};

const Dot = ({ kind, confirmed = true }: { kind: KnowledgeNodeKind; confirmed?: boolean }) => {
  const colors = useKindColors();
  return (
    <span
      aria-hidden
      className={css`
        display: inline-block;
        inline-size: 10px;
        block-size: 10px;
        border-radius: 50%;
        background: ${colors[kind]};
        opacity: ${confirmed ? 1 : 0.45};
        border: 1px ${confirmed ? 'solid' : 'dashed'} ${colors[kind]};
        flex-shrink: 0;
      `}
    />
  );
};

const NodeRow = ({
  node,
  onSelect,
  trailing,
}: {
  node: KnowledgeNode;
  onSelect: (id: string) => void;
  trailing?: React.ReactNode;
}) => {
  const { euiTheme } = useEuiTheme();
  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="center"
      responsive={false}
      className={css`
        padding: ${euiTheme.size.xs} 0;
      `}
    >
      <EuiFlexItem grow={false}>
        <Dot kind={node.kind} confirmed={node.certainty !== 'unconfirmed'} />
      </EuiFlexItem>
      <EuiFlexItem
        className={css`
          min-width: 0;
        `}
      >
        <EuiLink
          onClick={() => onSelect(node.id)}
          className={css`
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            display: block;
          `}
          data-test-subj={`nightshiftKnowledgeRow-${node.id}`}
        >
          {node.label}
        </EuiLink>
      </EuiFlexItem>
      {trailing ? <EuiFlexItem grow={false}>{trailing}</EuiFlexItem> : null}
    </EuiFlexGroup>
  );
};

const SectionTitle = ({ children }: { children: React.ReactNode }) => (
  <>
    <EuiSpacer size="m" />
    <EuiText size="xs" color="subdued">
      <h4
        className={css`
          text-transform: uppercase;
          letter-spacing: 0.04em;
        `}
      >
        {children}
      </h4>
    </EuiText>
    <EuiSpacer size="xs" />
  </>
);

/** What the map shows when nothing is selected: kinds of knowledge, certainty and search hits. */
export const OverviewPanel = ({
  graph,
  selectedKinds,
  onToggleKind,
  results,
  query,
  onSelect,
}: {
  graph: KnowledgeGraph;
  /** The type filter; empty means every type. */
  selectedKinds: KnowledgeNodeKind[];
  onToggleKind: (kind: KnowledgeNodeKind) => void;
  results: KnowledgeNode[] | undefined;
  query: string;
  onSelect: (id: string) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const colors = useKindColors();
  const byKind = useMemo(() => {
    const counts = new Map<KnowledgeNodeKind, { total: number; confirmed: number }>();
    for (const node of graph.nodes) {
      const entry = counts.get(node.kind) ?? { total: 0, confirmed: 0 };
      entry.total += 1;
      entry.confirmed += node.certainty === 'unconfirmed' ? 0 : 1;
      counts.set(node.kind, entry);
    }
    return [...counts.entries()].sort((a, b) =>
      a[0] === 'team' ? -1 : b[0] === 'team' ? 1 : b[1].total - a[1].total
    );
  }, [graph]);
  const confirmed = graph.nodes.filter((node) => node.certainty === 'confirmed').length;
  const learned = graph.nodes.filter((node) => node.certainty === 'learned').length;
  const total = graph.nodes.length;
  const share = total === 0 ? 0 : Math.round((confirmed / total) * 100);
  const learnedShare = total === 0 ? 0 : Math.round((learned / total) * 100);

  return (
    <div data-test-subj="nightshiftKnowledgeOverview">
      {results ? (
        <>
          <EuiTitle size="xs">
            <h3>
              {i18n.translate('xpack.nightshift.knowledge.overview.results', {
                defaultMessage: '{count, plural, one {# match} other {# matches}} for "{query}"',
                values: { count: results.length, query },
              })}
            </h3>
          </EuiTitle>
          <EuiSpacer size="s" />
          {results.slice(0, MAX_RESULTS).map((node) => (
            <NodeRow
              key={node.id}
              node={node}
              onSelect={onSelect}
              trailing={
                <EuiText size="xs" color="subdued">
                  {getKindSingularLabel(node.kind)}
                </EuiText>
              }
            />
          ))}
          <EuiHorizontalRule margin="m" />
        </>
      ) : null}
      <EuiText size="xs" color="subdued">
        <h4
          className={css`
            text-transform: uppercase;
            letter-spacing: 0.04em;
          `}
        >
          {i18n.translate('xpack.nightshift.knowledge.overview.certainty', {
            defaultMessage: 'How sure we are',
          })}
        </h4>
      </EuiText>
      <EuiSpacer size="s" />
      <div
        className={css`
          display: flex;
          block-size: 10px;
          border-radius: 5px;
          overflow: hidden;
          background: ${euiTheme.colors.backgroundBaseSubdued};
          border: 1px dashed ${euiTheme.colors.borderBasePlain};
        `}
        role="img"
        aria-label={`${share}% ${CONFIRMED}`}
      >
        <div
          className={css`
            inline-size: ${share}%;
            background: ${euiTheme.colors.success};
          `}
        />
        <div
          className={css`
            inline-size: ${learnedShare}%;
            background: ${euiTheme.colors.primary};
            opacity: 0.45;
          `}
        />
      </div>
      <EuiSpacer size="xs" />
      <EuiFlexGroup justifyContent="spaceBetween" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiText size="xs">
            <strong>{confirmed}</strong> {CONFIRMED.toLowerCase()}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            {learned > 0 ? (
              <>
                <strong>{learned}</strong> {LEARNED.toLowerCase()} ·{' '}
              </>
            ) : null}
            <strong>{total - confirmed - learned}</strong> {NOT_CONFIRMED.toLowerCase()}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
      <SectionTitle>
        {i18n.translate('xpack.nightshift.knowledge.overview.kinds', {
          defaultMessage: 'Knowledge',
        })}
      </SectionTitle>
      {byKind.map(([kind, counts]) => {
        const hidden = selectedKinds.length > 0 && !selectedKinds.includes(kind);
        return (
          <button
            key={kind}
            type="button"
            onClick={() => onToggleKind(kind)}
            aria-pressed={selectedKinds.includes(kind)}
            data-test-subj={`nightshiftKnowledgeKind-${kind}`}
            className={css`
              display: flex;
              align-items: center;
              gap: ${euiTheme.size.s};
              inline-size: 100%;
              padding: ${euiTheme.size.s};
              border-radius: ${euiTheme.border.radius.medium};
              opacity: ${hidden ? 0.45 : 1};
              text-align: start;
              &:hover {
                background: ${euiTheme.colors.backgroundBaseInteractiveHover};
              }
            `}
          >
            <EuiIcon type={KIND_ICONS[kind]} color={colors[kind]} aria-hidden />
            <EuiText
              size="s"
              className={css`
                flex: 1;
              `}
            >
              {getKindLabel(kind)}
            </EuiText>
            {counts.total - counts.confirmed > 0 && (
              <EuiText size="xs" color="subdued">
                {i18n.translate('xpack.nightshift.knowledge.overview.unconfirmedCount', {
                  defaultMessage: '{count} to confirm',
                  values: { count: counts.total - counts.confirmed },
                })}
              </EuiText>
            )}
            <EuiText size="s">
              <strong>{counts.total.toLocaleString()}</strong>
            </EuiText>
          </button>
        );
      })}
    </div>
  );
};
