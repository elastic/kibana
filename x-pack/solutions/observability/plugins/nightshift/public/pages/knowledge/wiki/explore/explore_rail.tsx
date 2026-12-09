/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, useEffect, useRef, useState } from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiText,
  EuiTitle,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { css, keyframes } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import type { KnowledgeNode, KnowledgeNodeKind } from '../knowledge_graph';
import { KIND_ICONS } from '../kind_style';
import { prefersReducedMotion, type TickerItem } from './explore_model';

export interface KindRow {
  kind: KnowledgeNodeKind;
  label: string;
  count: number;
  color: string;
}

export interface RecentRow {
  node: KnowledgeNode;
  /** "PagerDuty · just now". */
  meta: string;
}

export interface ExploreRailProps {
  total: number;
  kinds: KindRow[];
  selected: ReadonlySet<KnowledgeNodeKind>;
  onToggle: (kind: KnowledgeNodeKind) => void;
  onClear: () => void;
  /** The newest of each selected kind, listed under its row. */
  recentOf: (kind: KnowledgeNodeKind) => RecentRow[];
  onRowClick: (id: string) => void;
  onRowHover: (id: string | undefined) => void;
  /** The Just found list, newest first, while things arrive. */
  ticker?: TickerItem[];
  colorOf: (node: KnowledgeNode) => string;
  sourceIcons: (node: KnowledgeNode) => Array<{ label: string; icon?: IconType }>;
  agoOf: (at: number) => string;
  /** Under the types: the sources and how their scans are doing. */
  sources?: React.ReactNode;
  /** Under the map rather than beside it. */
  narrow: boolean;
  height: number;
}

const slideIn = keyframes`
  from { opacity: 0; transform: translateY(-8px); }
  to { opacity: 1; transform: none; }
`;
const flash = (color: string) => keyframes`
  from { background-color: ${color}; }
  to { background-color: transparent; }
`;

/** A number that counts up to its new value instead of jumping (at once with reduced motion). */
export const useTickingCount = (value: number, durationMs = 450): number => {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (prefersReducedMotion() || typeof window.requestAnimationFrame !== 'function') {
      setShown(value);
      from.current = value;
      return;
    }
    const start = performance.now();
    const origin = from.current;
    let id = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      const next = Math.round(origin + (value - origin) * t);
      setShown(next);
      from.current = next;
      if (t < 1) {
        id = window.requestAnimationFrame(step);
      }
    };
    id = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(id);
  }, [value, durationMs]);
  return shown;
};

/** A source's logo; connector logos load lazily, so a dot stands in until they do. */
export const SourceLogo = ({
  icon,
  label,
  size = 's',
}: {
  icon: IconType;
  label?: string;
  size?: 's' | 'm';
}) => (
  <Suspense fallback={<EuiIcon type="dot" size={size} aria-hidden />}>
    <EuiIcon type={icon} size={size} title={label} aria-hidden={label ? undefined : true} />
  </Suspense>
);

const Count = ({ value }: { value: number }) => <>{useTickingCount(value).toLocaleString()}</>;

/**
 * The Explore view's right rail, like a details panel: what was just found (while it arrives), the
 * types with their counts (click to highlight them on the canvas; several at once), and the
 * sources. Under the map on narrow screens.
 */
export const ExploreRail = ({
  total,
  kinds,
  selected,
  onToggle,
  onClear,
  recentOf,
  onRowClick,
  onRowHover,
  ticker,
  colorOf,
  sourceIcons,
  agoOf,
  sources,
  narrow,
  height,
}: ExploreRailProps) => {
  const { euiTheme } = useEuiTheme();
  const row = css`
    display: flex;
    align-items: center;
    gap: ${euiTheme.size.s};
    inline-size: 100%;
    padding: ${euiTheme.size.xs} ${euiTheme.size.s};
    border: none;
    border-radius: ${euiTheme.border.radius.small};
    background: transparent;
    text-align: start;
    cursor: pointer;
    color: inherit;
    &:hover,
    &:focus-visible {
      background: ${euiTheme.colors.backgroundBaseInteractiveHover};
    }
    &[aria-pressed='true'] {
      background: ${euiTheme.colors.backgroundBaseInteractiveSelect};
    }
  `;
  const flashIn = flash(euiTheme.colors.backgroundLightSuccess);
  const nodeRow = (node: KnowledgeNode, meta: string, testSubj: string, fresh = false) => (
    <button
      type="button"
      key={node.id}
      className={css`
        ${row};
        ${fresh ? `animation: ${slideIn} 300ms ease-out, ${flashIn} 1200ms ease-out;` : ''}
        @media (prefers-reduced-motion: reduce) {
          animation: none;
        }
      `}
      onClick={() => onRowClick(node.id)}
      onMouseEnter={() => onRowHover(node.id)}
      onMouseLeave={() => onRowHover(undefined)}
      onFocus={() => onRowHover(node.id)}
      onBlur={() => onRowHover(undefined)}
      data-test-subj={testSubj}
    >
      <EuiIcon type={KIND_ICONS[node.kind] ?? 'dot'} color={colorOf(node)} size="m" aria-hidden />
      <span
        className={css`
          flex: 1 1 auto;
          min-inline-size: 0;
        `}
      >
        <EuiText size="s">
          <span
            className={css`
              display: block;
              overflow: hidden;
              text-overflow: ellipsis;
              white-space: nowrap;
              font-weight: ${euiTheme.font.weight.medium};
            `}
          >
            {node.label}
          </span>
        </EuiText>
        <EuiText size="xs" color="subdued">
          {meta}
        </EuiText>
      </span>
      {sourceIcons(node).map(({ label, icon }) =>
        icon ? <SourceLogo key={label} icon={icon} label={label} /> : null
      )}
    </button>
  );

  return (
    <div
      data-test-subj="nightshiftExploreRail"
      data-narrow={narrow}
      className={css`
        inline-size: ${narrow ? '100%' : '290px'};
        flex: none;
        max-block-size: ${narrow ? 'none' : `${height}px`};
        overflow-y: auto;
        padding: ${euiTheme.size.s};
        border: ${euiTheme.border.thin};
        border-radius: ${euiTheme.border.radius.medium};
        background: ${euiTheme.colors.backgroundBasePlain};
      `}
    >
      {ticker && ticker.length > 0 ? (
        <div data-test-subj="nightshiftExploreTicker">
          <EuiTitle size="xxxs">
            <h4>
              {i18n.translate('xpack.nightshift.knowledge.explore.justFound', {
                defaultMessage: 'Just found',
              })}
            </h4>
          </EuiTitle>
          <div role="list" aria-live="polite">
            {ticker.map(({ node, at }) => (
              <div role="listitem" key={node.id}>
                {nodeRow(node, agoOf(at), `nightshiftExploreTicker-${node.id}`, true)}
              </div>
            ))}
          </div>
          <EuiHorizontalRule margin="s" />
        </div>
      ) : null}
      <EuiTitle size="xxs">
        <h3 data-test-subj="nightshiftExploreRailTotal">
          {i18n.translate('xpack.nightshift.knowledge.explore.foundSoFar', {
            defaultMessage: '{count} found',
            values: { count: total.toLocaleString() },
          })}
        </h3>
      </EuiTitle>
      <button
        type="button"
        className={row}
        aria-pressed={selected.size === 0}
        onClick={onClear}
        data-test-subj="nightshiftExploreKind-all"
      >
        <EuiIcon type="globe" aria-hidden />
        <EuiText size="s">
          {i18n.translate('xpack.nightshift.knowledge.explore.all', { defaultMessage: 'All' })}
        </EuiText>
      </button>
      {kinds.map(({ kind, label, count, color }) => (
        <div key={kind}>
          <button
            type="button"
            className={row}
            aria-pressed={selected.has(kind)}
            onClick={() => onToggle(kind)}
            data-test-subj={`nightshiftExploreKind-${kind}`}
          >
            <EuiIcon type={KIND_ICONS[kind] ?? 'dot'} color={color} aria-hidden />
            <span
              aria-hidden
              className={css`
                inline-size: 8px;
                block-size: 8px;
                border-radius: 50%;
                background: ${color};
                box-shadow: 0 0 6px ${color};
              `}
            />
            <EuiFlexGroup gutterSize="xs" responsive={false} justifyContent="spaceBetween">
              <EuiFlexItem>
                <EuiText size="s">{label}</EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText size="s" data-test-subj={`nightshiftExploreKindCount-${kind}`}>
                  <strong>
                    <Count value={count} />
                  </strong>
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          </button>
          {selected.has(kind) ? (
            <div
              className={css`
                padding-inline-start: ${euiTheme.size.m};
              `}
              data-test-subj={`nightshiftExploreRecent-${kind}`}
            >
              {recentOf(kind).map(({ node, meta }) =>
                nodeRow(node, meta, `nightshiftExploreRecentRow-${node.id}`)
              )}
            </div>
          ) : null}
        </div>
      ))}
      {sources ? (
        <>
          <EuiHorizontalRule margin="s" />
          {sources}
        </>
      ) : null}
    </div>
  );
};
