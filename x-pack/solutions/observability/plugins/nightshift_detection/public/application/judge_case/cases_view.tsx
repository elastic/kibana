/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { css } from '@emotion/react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButtonIcon,
  EuiCode,
  EuiCodeBlock,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { KbnInfoCallout } from '@kbn/ui-callout';
import type { DependencyGraph, DependencyGraphEdge } from '../../../common/dependency_map';
import type {
  IdentityReplay,
  JudgeCaseReplayEntry,
  JudgeCaseReplayResponse,
} from '../../../common/judge_case_replay';
import { JoinsView, formatJoinsSummary } from './joins_view';

const STATUSES = ['found', 'empty', 'error', 'skipped'] as const;

interface FactItem {
  label: string;
  value: React.ReactNode;
  isId?: boolean;
  note?: string;
  'data-test-subj'?: string;
}

interface FactsProps {
  items: FactItem[];
  'data-test-subj'?: string;
}

function Facts({ items, 'data-test-subj': dataTestSubj }: FactsProps) {
  const { euiTheme } = useEuiTheme();
  const grid = css({
    display: 'grid',
    gridTemplateColumns: 'minmax(7em, max-content) 1fr',
    columnGap: euiTheme.size.l,
    rowGap: euiTheme.size.xs,
    alignItems: 'baseline',
    overflowWrap: 'anywhere',
  });

  return (
    <EuiText size="xs" data-test-subj={dataTestSubj}>
      <div css={grid}>
        {items.map(({ label, value, isId, note, 'data-test-subj': itemTestSubj }) => (
          <React.Fragment key={label}>
            <EuiText size="xs" color="subdued">
              {label}
            </EuiText>
            <div data-test-subj={itemTestSubj}>
              {isId ? <EuiCode transparentBackground>{value}</EuiCode> : value}
              {note && (
                <EuiText size="xs" color="subdued">
                  {note}
                </EuiText>
              )}
            </div>
          </React.Fragment>
        ))}
      </div>
    </EuiText>
  );
}

const getSeriesItems = ({ series }: { series: IdentityReplay['series'] }): FactItem[] => [
  {
    label: 'Signal',
    value: `${series.status} · ${series.role} · value ${series.value ?? 'none'}`,
  },
  { label: 'Strategy', value: series.strategy },
  { label: 'Source', value: series.source_id ?? 'none', isId: true },
  { label: 'Fingerprint', value: series.fingerprint, isId: true },
  { label: 'Group hash', value: series.group_hash, isId: true },
];

interface EdgeColumnProps {
  title: string;
  empty: string;
  edges: DependencyGraphEdge[];
  'data-test-subj': string;
}

function EdgeColumn({ title, empty, edges, 'data-test-subj': dataTestSubj }: EdgeColumnProps) {
  return (
    <EuiPanel hasBorder hasShadow={false} paddingSize="s" data-test-subj={dataTestSubj}>
      <EuiText size="xs" color="subdued">
        {title}
      </EuiText>
      <EuiSpacer size="xs" />
      {edges.length === 0 ? (
        <EuiText size="xs" color="subdued">
          <em>{empty}</em>
        </EuiText>
      ) : (
        <EuiFlexGroup direction="column" gutterSize="xs">
          {edges.map(({ source, target, kind, corroborated }) => (
            <EuiFlexItem key={`${source}>${target}`} grow={false}>
              <EuiText size="xs">
                {source} → {target}{' '}
                <EuiBadge color="hollow">{corroborated ? `${kind}, corroborated` : kind}</EuiBadge>
              </EuiText>
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
      )}
    </EuiPanel>
  );
}

const NO_EDGE_TEXT = {
  inTopology: 'No edge in the KI topology. Unproven, not "no dependencies".',
  notInTopology:
    'No service node with this exact name in the KI topology; the topology may spell it differently.',
} as const;

interface DependenciesViewProps {
  dependencies: DependencyGraph;
}

function DependenciesView({
  dependencies: { root, edges, in_topology: inTopology, omitted_edges: omittedEdges },
}: DependenciesViewProps) {
  return (
    <EuiFlexGroup
      gutterSize="s"
      alignItems="stretch"
      responsive={false}
      data-test-subj="nightshiftDetectionInspectorCaseDependencies"
    >
      <EuiFlexItem>
        <EdgeColumn
          title="Depended on by (upstream)"
          empty="Nothing depends on it"
          edges={edges.filter(({ direction }) => direction === 'upstream')}
          data-test-subj="nightshiftDetectionInspectorCaseUpstream"
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false} css={{ justifyContent: 'center' }}>
        <EuiIcon type="sortRight" color="subdued" aria-hidden="true" />
      </EuiFlexItem>
      <EuiFlexItem>
        <EuiPanel color="primary" hasShadow={false} paddingSize="s">
          <EuiText size="xs" color="subdued">
            Service
          </EuiText>
          <EuiSpacer size="xs" />
          <EuiText size="s">
            <strong data-test-subj="nightshiftDetectionInspectorCaseDependenciesRoot">
              {root}
            </strong>
          </EuiText>
          {edges.length === 0 && inTopology !== undefined && (
            <>
              <EuiSpacer size="xs" />
              <EuiText
                size="xs"
                color={inTopology ? 'warning' : 'danger'}
                data-test-subj="nightshiftDetectionInspectorCaseNoEdge"
              >
                {inTopology ? NO_EDGE_TEXT.inTopology : NO_EDGE_TEXT.notInTopology}
              </EuiText>
            </>
          )}
          {omittedEdges ? (
            <EuiText size="xs" color="subdued">
              {omittedEdges} more edges not shown.
            </EuiText>
          ) : null}
        </EuiPanel>
      </EuiFlexItem>
      <EuiFlexItem grow={false} css={{ justifyContent: 'center' }}>
        <EuiIcon type="sortRight" color="subdued" aria-hidden="true" />
      </EuiFlexItem>
      <EuiFlexItem>
        <EdgeColumn
          title="Depends on (downstream)"
          empty="No dependency"
          edges={edges.filter(({ direction }) => direction === 'downstream')}
          data-test-subj="nightshiftDetectionInspectorCaseDownstream"
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
}

interface CaseItem {
  key: string;
  entry: JudgeCaseReplayEntry;
}

const formatIdentityOutcome = (identity: IdentityReplay | undefined): string | undefined => {
  const result = identity?.result;
  if (!result) {
    return undefined;
  }
  return result.outcome === 'none' ? `none (${result.reason})` : result.outcome;
};

const formatEvidenceStatus = (counts: Record<(typeof STATUSES)[number], number>): string => {
  const parts = STATUSES.filter((status) => counts[status] > 0).map(
    (status) => `${counts[status]} ${status}`
  );
  return parts.length > 0 ? parts.join(', ') : 'none';
};

const formatDependencies = (dependencies?: DependencyGraph): string =>
  dependencies
    ? `${dependencies.coverage}${dependencies.reason ? ` (${dependencies.reason})` : ''} · ${
        dependencies.edges.length
      } edges`
    : '-';

type CaseSignal = Extract<JudgeCaseReplayEntry, { case: unknown }>['case']['signal'];

/**
 * What tells two cases of one title apart: the check that raised the signal (a strategy can raise
 * several for one knowledge indicator), what it measured, and the minute it is about.
 */
const formatCheckLine = ({ details, measure, window }: CaseSignal): string | undefined => {
  const { check } = details;
  const { value, meaning } = measure;
  const measured =
    value === undefined
      ? undefined
      : [value.toLocaleString('en-US'), meaning].filter(Boolean).join(' ');
  const parts = [
    typeof check === 'string' ? check.replace(/_/g, ' ') : undefined,
    measured,
    `until ${window.to.slice(11, 19)}Z`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : undefined;
};

interface CaseDetailsProps {
  entry: JudgeCaseReplayEntry;
}

function CaseDetails({ entry }: CaseDetailsProps) {
  if ('error' in entry) {
    return (
      <EuiText size="xs" color="danger" data-test-subj="nightshiftDetectionInspectorCaseError">
        {entry.error}
      </EuiText>
    );
  }

  const {
    diagnostics: { budget, omitted, skipped_evidence: skippedEvidence },
  } = entry;
  const omittedTotal = Object.values(omitted).reduce((sum, count) => sum + count, 0);
  const skippedTotal = Object.values(skippedEvidence).reduce((sum, count) => sum + count, 0);

  return (
    <div style={{ width: '100%' }}>
      <Facts
        data-test-subj="nightshiftDetectionInspectorSeries"
        items={[
          ...(entry.identity ? getSeriesItems({ series: entry.identity.series }) : []),
          {
            label: 'Identity',
            value: `${formatIdentityOutcome(entry.identity) ?? 'unknown'} · case ${
              entry.case.kind
            }`,
            note: 'No event holds the series: the replay has no events yet.',
            'data-test-subj': 'nightshiftDetectionInspectorCaseIdentity',
          },
          ...(entry.baseline
            ? [
                {
                  label: 'Comparison',
                  value: entry.baseline.comparison,
                  note: entry.baseline.reason,
                },
              ]
            : []),
          {
            label: 'Evidence',
            value: `${formatEvidenceStatus(entry.evidence_status)} · ${budget.evidence_chars}/${
              budget.max_evidence_chars
            } chars${budget.over_budget ? ' · over budget' : ''} · omitted ${omittedTotal} · evidence skipped ${skippedTotal}`,
            'data-test-subj': 'nightshiftDetectionInspectorCaseSize',
          },
        ]}
      />
      {entry.dependencies && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="xs">
            <strong>Dependencies</strong>
          </EuiText>
          <EuiSpacer size="xs" />
          <DependenciesView dependencies={entry.dependencies} />
          <EuiSpacer size="s" />
          <EuiCodeBlock
            language="json"
            fontSize="s"
            paddingSize="s"
            isCopyable
            overflowHeight={300}
            data-test-subj="nightshiftDetectionInspectorCaseDependenciesJson"
          >
            {JSON.stringify(entry.dependencies, null, 2)}
          </EuiCodeBlock>
        </>
      )}
      {entry.joins && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="xs">
            <strong>Joins</strong> <EuiBadge color="hollow">what-if</EuiBadge>
          </EuiText>
          <EuiSpacer size="xs" />
          <JoinsView joins={entry.joins} signalTitle={entry.title} />
        </>
      )}
      <EuiSpacer size="s" />
      <EuiText size="xs">
        <strong>Case</strong>
      </EuiText>
      <EuiCodeBlock language="json" fontSize="s" paddingSize="s" isCopyable overflowHeight={400}>
        {JSON.stringify(entry.case, null, 2)}
      </EuiCodeBlock>
    </div>
  );
}

interface CasesViewProps {
  result: JudgeCaseReplayResponse;
}

export function CasesView({ result }: CasesViewProps) {
  const { cases, reader } = result;
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());

  const items: CaseItem[] = cases.map((entry, index) => ({
    key: `${entry.group_hash}:${entry.bucket_start}:${index}`,
    entry,
  }));

  const toggleExpanded = (key: string) =>
    setExpandedKeys((previous) => {
      const next = new Set(previous);
      if (!next.delete(key)) {
        next.add(key);
      }
      return next;
    });

  const columns: Array<EuiBasicTableColumn<CaseItem>> = [
    {
      name: 'Case',
      render: ({ entry }: CaseItem) => {
        const title =
          !('error' in entry) && entry.case.signal.status === 'no_data'
            ? `${entry.title} · no_data`
            : entry.title;
        const checkLine = 'error' in entry ? undefined : formatCheckLine(entry.case.signal);
        return (
          <EuiFlexGroup direction="column" gutterSize="none" responsive={false}>
            <EuiFlexItem grow={false}>{title}</EuiFlexItem>
            {checkLine && (
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued" data-test-subj="nightshiftDetectionCaseCheck">
                  {checkLine}
                </EuiText>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        );
      },
    },
    {
      name: 'Kind',
      width: '8em',
      render: ({ entry }: CaseItem) => ('error' in entry ? '-' : entry.case.kind),
    },
    {
      name: 'Age',
      width: '7em',
      render: ({ entry }: CaseItem) =>
        entry.age_minutes === undefined ? 'unknown' : `${entry.age_minutes} min`,
    },
    {
      name: 'Comparison',
      width: '9em',
      render: ({ entry }: CaseItem) => entry.baseline?.comparison ?? '-',
    },
    {
      name: 'Evidence',
      width: '14em',
      render: ({ entry }: CaseItem) =>
        'error' in entry ? entry.error : formatEvidenceStatus(entry.evidence_status),
    },
    {
      name: 'Dependencies',
      width: '14em',
      render: ({ entry }: CaseItem) => formatDependencies(entry.dependencies),
    },
    {
      name: 'Joins',
      width: '12em',
      render: ({ entry }: CaseItem) => formatJoinsSummary(entry.joins),
    },
    {
      name: 'Size',
      width: '8em',
      render: ({ entry }: CaseItem) => ('error' in entry ? '-' : `${entry.size_chars} chars`),
    },
    {
      width: '40px',
      isExpander: true,
      render: ({ key }: CaseItem) => {
        const label = expandedKeys.has(key) ? 'Hide the case' : 'Show the case';
        return (
          <EuiToolTip content={label} disableScreenReaderOutput>
            <EuiButtonIcon
              data-test-subj="nightshiftDetectionInspectorCaseToggle"
              aria-label={label}
              iconType={expandedKeys.has(key) ? 'chevronSingleDown' : 'chevronSingleRight'}
              onClick={() => toggleExpanded(key)}
            />
          </EuiToolTip>
        );
      },
    },
  ];

  const itemIdToExpandedRowMap = Object.fromEntries(
    items
      .filter(({ key }) => expandedKeys.has(key))
      .map(({ key, entry }) => [key, <CaseDetails entry={entry} />])
  );

  return (
    <div data-test-subj="nightshiftDetectionInspectorCases">
      <KbnInfoCallout
        size="s"
        title="Evidence is read with your own access: indices you can't read come back as errors or empty."
      />
      <EuiSpacer size="s" />
      <EuiText size="xs" color="subdued">
        Evidence queries started {reader.started} of {reader.max_queries}, {reader.skipped} skipped
        for the cap
      </EuiText>
      <EuiSpacer size="s" />
      <EuiBasicTable
        tableCaption="Cases replayed from the newest signals, newest first"
        items={items}
        itemId="key"
        itemIdToExpandedRowMap={itemIdToExpandedRowMap}
        columns={columns}
        noItemsMessage="The space has no stored signals."
        compressed
      />
    </div>
  );
}
