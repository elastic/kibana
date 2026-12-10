/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, useEffect, useRef, useState } from 'react';
import {
  EuiIcon,
  EuiLoadingSpinner,
  EuiNotificationBadge,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import type { KnowledgeNodeKind } from '../knowledge_graph';
import { KIND_ICONS } from '../kind_style';
import { prefersReducedMotion } from './explore_model';
import { withAlpha } from './explore_draw';

/**
 * The little pieces that float on the Explore canvas: the title chip, the slim type rail on the
 * right edge, and source logos. The canvas stays the whole picture; nothing here is a list.
 */

export interface KindRow {
  kind: KnowledgeNodeKind;
  label: string;
  count: number;
  color: string;
}

export interface SourceStatus {
  id: string;
  label: string;
  icon?: IconType;
  state: 'scanning' | 'done' | 'failed';
}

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

/** 1,438 as "1.4k" so a badge stays small. */
export const compactCount = (value: number): string =>
  value >= 10000
    ? `${Math.round(value / 1000)}k`
    : value >= 1000
      ? `${(Math.floor(value / 100) / 10).toString()}k`
      : String(value);

const TickingCount = ({ value, compact = false }: { value: number; compact?: boolean }) => {
  const shown = useTickingCount(value);
  return <>{compact ? compactCount(shown) : shown.toLocaleString()}</>;
};

/** "1,438 found", with a spinner while finding and a check once done. */
export const TitleChip = ({
  total,
  of,
  busy,
  done,
}: {
  total: number;
  /** With a filter on: how many there are in all, so the chip reads "X of Y found". */
  of?: number;
  busy?: boolean;
  done?: boolean;
}) => {
  const { euiTheme } = useEuiTheme();
  return (
    <div
      data-test-subj="nightshiftExploreTitleChip"
      className={css`
        display: inline-flex;
        align-items: center;
        gap: ${euiTheme.size.s};
        padding: ${euiTheme.size.xs} ${euiTheme.size.m};
        border-radius: ${euiTheme.size.l};
        background: ${withAlpha(euiTheme.colors.backgroundBasePlain, 0.88)};
        box-shadow: 0 1px 6px rgba(0, 0, 0, 0.12);
      `}
    >
      {busy ? (
        <EuiLoadingSpinner size="s" data-test-subj="nightshiftExploreBusy" />
      ) : done ? (
        <EuiIcon
          type="checkCircleFill"
          color="success"
          size="s"
          title={i18n.translate('xpack.nightshift.knowledge.explore.allDone', {
            defaultMessage: 'Everything is in',
          })}
          data-test-subj="nightshiftExploreDone"
        />
      ) : null}
      <EuiText
        size="s"
        data-test-subj="nightshiftExploreTotal"
        css={{ fontVariantNumeric: 'tabular-nums' }}
      >
        <strong>
          {of === undefined
            ? i18n.translate('xpack.nightshift.knowledge.explore.found', {
                defaultMessage: '{count} found',
                values: { count: total.toLocaleString() },
              })
            : i18n.translate('xpack.nightshift.knowledge.explore.foundOf', {
                defaultMessage: '{count} of {all} found',
                values: { count: total.toLocaleString(), all: of.toLocaleString() },
              })}
        </strong>
      </EuiText>
    </div>
  );
};

/**
 * The slim rail on the canvas's right edge: one icon per type found with its count. Everything
 * shows until a type is picked; then only the picked types do (pick more to add them, pick one
 * again to drop it; dropping the last shows everything again).
 */
export const KindRail = ({
  kinds,
  selected,
  onToggle,
}: {
  kinds: KindRow[];
  selected: ReadonlySet<KnowledgeNodeKind>;
  onToggle: (kind: KnowledgeNodeKind) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const button = (active: boolean, color: string) => css`
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1px;
    inline-size: 36px;
    min-block-size: 36px;
    padding: 4px 0;
    border: none;
    border-radius: 18px;
    cursor: pointer;
    background: ${active ? color : 'transparent'};
    box-shadow: ${active ? `0 0 10px ${withAlpha(color, 0.6)}` : 'none'};
    transition: background 150ms;
    &:hover,
    &:focus-visible {
      background: ${active ? color : euiTheme.colors.backgroundBaseInteractiveHover};
    }
  `;
  return (
    <div
      role="toolbar"
      aria-label={i18n.translate('xpack.nightshift.knowledge.explore.railLabel', {
        defaultMessage: 'Show only some types',
      })}
      data-test-subj="nightshiftExploreRail"
      className={css`
        position: absolute;
        inset-inline-end: ${euiTheme.size.s};
        inset-block-start: ${euiTheme.size.s};
        z-index: 2;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: ${euiTheme.size.s};
        inline-size: 44px;
        padding: ${euiTheme.size.xs} 0;
        border-radius: 22px;
        background: ${withAlpha(euiTheme.colors.backgroundBasePlain, 0.82)};
        box-shadow: 0 1px 6px rgba(0, 0, 0, 0.12);
      `}
    >
      {kinds.map(({ kind, label, count, color }) => {
        const active = selected.has(kind);
        const text = `${label} · ${count.toLocaleString()}`;
        return (
          <EuiToolTip key={kind} content={text} position="left" disableScreenReaderOutput>
            <button
              type="button"
              aria-label={text}
              aria-pressed={active}
              className={button(active, color)}
              onClick={() => onToggle(kind)}
              data-test-subj={`nightshiftExploreKind-${kind}`}
            >
              <EuiIcon
                type={KIND_ICONS[kind] ?? 'dot'}
                color={active ? 'ghost' : color}
                aria-hidden
              />
              <EuiNotificationBadge
                size="s"
                color="subdued"
                data-test-subj={`nightshiftExploreKindCount-${kind}`}
              >
                <TickingCount value={count} compact />
              </EuiNotificationBadge>
            </button>
          </EuiToolTip>
        );
      })}
    </div>
  );
};

/**
 * The connected sources, small at the bottom-left of the showcase: each logo with a spinner while
 * it scans or a check when done. Purely informational, never a filter; an item found by several
 * sources is one item.
 */
export const SourcesStrip = ({ sources, note }: { sources: SourceStatus[]; note?: string }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <div
      data-test-subj="nightshiftExploreSources"
      className={css`
        position: absolute;
        left: ${euiTheme.size.m};
        bottom: ${euiTheme.size.m};
        z-index: 2;
        display: inline-flex;
        align-items: center;
        gap: ${euiTheme.size.s};
        padding: ${euiTheme.size.xs} ${euiTheme.size.s};
        border-radius: ${euiTheme.size.l};
        background: ${withAlpha(euiTheme.colors.backgroundBasePlain, 0.8)};
        pointer-events: none;
      `}
    >
      {sources.map((source) => (
        <span
          key={source.id}
          data-test-subj={`nightshiftExploreSource-${source.id}`}
          data-state={source.state}
          title={source.label}
          className={css`
            display: inline-flex;
            align-items: center;
            gap: 2px;
          `}
        >
          {source.icon ? <SourceLogo icon={source.icon} label={source.label} /> : null}
          {source.state === 'scanning' ? (
            <EuiLoadingSpinner size="s" />
          ) : source.state === 'failed' ? (
            <EuiIcon type="warning" color="danger" size="s" aria-hidden />
          ) : (
            <EuiIcon type="check" color="success" size="s" aria-hidden />
          )}
        </span>
      ))}
      {note ? (
        <EuiText size="xs" color="subdued" data-test-subj="nightshiftExploreNote">
          {note}
        </EuiText>
      ) : null}
    </div>
  );
};
