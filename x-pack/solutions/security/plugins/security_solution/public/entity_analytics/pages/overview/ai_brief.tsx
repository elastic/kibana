/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiSpacer,
  EuiText,
  EuiWrappingPopover,
} from '@elastic/eui';
import { getRiskChange, isHighRisk, type OverviewEntity, type TrendPoint } from './overview_data';
import type { OverviewPeriod } from './overview_period';
import type { OverviewSignal } from './use_overview_signals';

const joinAnd = (items: React.ReactNode[]) =>
  items.flatMap((item, i) => [
    i === 0 ? '' : i === items.length - 1 ? ' and ' : ', ',
    <React.Fragment key={i}>{item}</React.Fragment>,
  ]);

const briefLines = (
  entities: OverviewEntity[],
  trend: TrendPoint[],
  signals: OverviewSignal[],
  period?: OverviewPeriod
): React.ReactNode[] => {
  // Without a period the brief covers the last 24 hours, as worded below.
  const phrase = period?.phrase;
  const change = (entity: OverviewEntity) =>
    phrase ? getRiskChange(entity, period.days) : entity.delta24h;
  const ranked = [...entities].sort((a, b) => b.risk - a.risk);
  const top = ranked[0];
  const now = trend.at(-1)?.high ?? 0;
  const before = (phrase ? trend[0] : trend.at(-2))?.high ?? now;
  const turned = ranked.filter((e) => e.level === 'Critical' && e.isNewToCritical);
  const movers = entities.filter((e) => change(e) >= 10).length;
  const watchHigh = entities.filter((e) => isHighRisk(e.level) && e.watchlists.length);
  const watchNames = Array.from(new Set(watchHigh.flatMap((e) => e.watchlists))).slice(0, 3);
  const lines: React.ReactNode[] = [];
  if (top) {
    lines.push(
      <>
        <strong>{top.name}</strong>
        {' is the riskiest entity at '}
        <strong>{top.risk.toFixed(2)}</strong>
        {change(top) >= 0.05
          ? `, up ${change(top).toFixed(1)} ${phrase ?? 'in 24 hours'}.`
          : '.'}
      </>
    );
  }
  if (turned.length) {
    lines.push(
      <>
        {joinAnd(turned.map((e) => <strong>{e.name}</strong>))}
        {' turned critical today.'}
      </>
    );
  }
  lines.push(
    <>
      {'High-risk entities '}
      {now > before ? `rose from ${before} to ` : now < before ? `fell from ${before} to ` : 'held at '}
      <strong>{now}</strong>
      {` ${phrase ?? 'since yesterday'}; ${movers} ${
        movers === 1 ? 'entity' : 'entities'
      } gained 10 or more points.`}
    </>
  );
  if (watchHigh.length) {
    lines.push(
      `${watchHigh.length} watchlisted ${watchHigh.length === 1 ? 'entity is' : 'entities are'} high risk (${watchNames.join(', ')}).`
    );
  }
  const unscored = entities.filter((e) => e.level === 'Unknown').length;
  const unassigned = entities.filter((e) => e.criticality === 'unassigned').length;
  lines.push(
    `${unscored} entities have no risk score yet and ${unassigned} no asset criticality — assigning it sharpens the ranking.`
  );
  return lines;
};

/** A short templated summary of what changed, in a popover on the header's AI brief button. */
export const AiBriefPopover: React.FC<{
  anchor: HTMLElement;
  onClose: () => void;
  entities: OverviewEntity[];
  trend: TrendPoint[];
  signals: OverviewSignal[];
  /** The window the brief covers; the last 24 hours when absent. */
  period?: OverviewPeriod;
}> = ({ anchor, onClose, entities, trend, signals, period }) => (
  <EuiWrappingPopover
    button={anchor}
    isOpen
    closePopover={onClose}
    anchorPosition="downRight"
    panelPaddingSize="m"
    aria-label="AI brief"
  >
    <div css={{ width: 420 }}>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiIcon type="sparkles" color="primary" />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="s">
            <strong>{'AI brief'}</strong>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            {'AI-generated · just now'}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiText size="s">
        <ul>
          {briefLines(entities, trend, signals, period).map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      </EuiText>
    </div>
  </EuiWrappingPopover>
);
