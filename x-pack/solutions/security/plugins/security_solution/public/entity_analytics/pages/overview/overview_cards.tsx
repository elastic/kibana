/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiAvatar,
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHealth,
  EuiHorizontalRule,
  EuiIcon,
  EuiLink,
  EuiLoadingSpinner,
  EuiPanel,
  EuiText,
  EuiTextColor,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { useGetLinkProps } from '@kbn/security-solution-navigation/links';
import { DistributionBar } from '@kbn/security-solution-distribution-bar';
import type { EntityType } from '../../../../common/entity_analytics/types';
import type { EntityRiskLevels } from '../../../../common/api/entity_analytics/common';
import type { CriticalityLevelWithUnassigned } from '../../../../common/entity_analytics/asset_criticality/types';
import { SecurityPageName } from '../../../app/types';
import { useAddIntegrationsUrl } from '../../../common/hooks/use_add_integrations_url';
import { RiskScoreCell } from '../../components/home/entities_table/risk_score_cell';
import { EntityIconByType } from '../../components/entity_store/entity_icon_by_type';
import { GraphIcon } from '../../components/home/entities_grid/components/cells/row_actions_cell';
import { getCriticalityLevelColor } from '../../components/asset_criticality/asset_criticality_badge';
import { CRITICALITY_LEVEL_TITLE } from '../../components/asset_criticality/translations';
import {
  CRITICALITY_LEVELS,
  RISK_LEVELS,
  countByLevel,
  isHighRisk,
  type OverviewData,
  type OverviewEntity,
  type TrendPoint,
} from './overview_data';
import type { OverviewSignal } from './use_overview_signals';
import {
  ChangeIndicator,
  ConcentrationBar,
  HighRiskTrendChart,
  OverviewCard,
  ReviewTrack,
  getMetricFontCss,
  getRiskLevelColor,
  listCss,
  useOverviewLayout,
  useRowCss,
} from './overview_parts';
import { useOverviewPeriod } from './overview_period';

type LinkParams = Record<string, string>;

/** Links into the EA pages, with their URL state, navigating inside the app. */
export const useOverviewLinks = () => {
  const getLinkProps = useGetLinkProps();
  return useMemo(() => {
    const toPage = (id: SecurityPageName) => (params?: LinkParams) =>
      getLinkProps({ id, path: params ? `?${new URLSearchParams(params).toString()}` : undefined });
    return {
      allEntities: toPage(SecurityPageName.entityAnalyticsHomePage),
      riskLandscape: toPage(SecurityPageName.entityAnalyticsRiskLandscape),
      settings: toPage(SecurityPageName.entityAnalyticsManagement),
      /** The settings page on one of its tabs, by the tab's ID in the URL. */
      settingsTab: (tab: string) =>
        getLinkProps({ id: SecurityPageName.entityAnalyticsManagement, path: `/${tab}` }),
    };
  }, [getLinkProps]);
};
export type OverviewLinks = ReturnType<typeof useOverviewLinks>;

export const LEVEL_LABEL: Record<EntityRiskLevels, string> = {
  Critical: 'Critical',
  High: 'High',
  Moderate: 'Moderate',
  Low: 'Low',
  Unknown: 'No score',
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const blockLinkCss = css`
  display: block;
  color: inherit;
  &:hover {
    text-decoration: none;
  }
`;

// ---------- Risk posture ----------

export const RiskPostureCard: React.FC<{
  entities: OverviewEntity[];
  trend: TrendPoint[];
  links: OverviewLinks;
  /** Opens an entity's flyout; for versions of the panel that name entities. */
  onOpen?: (entity: OverviewEntity) => void;
}> = ({ entities, trend, links }) => {
  const { euiTheme } = useEuiTheme();
  const now = trend.at(-1)?.high ?? 0;
  const change = now - (trend.at(-2)?.high ?? now);
  return (
    <EuiPanel hasBorder paddingSize="none" component="section" aria-label="Risk posture">
      <div css={{ padding: euiTheme.size.l }}>
        <EuiFlexGroup gutterSize="xl" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false} css={{ minWidth: 220 }}>
            <EuiToolTip content="Show the high- and critical-risk entities in All entities">
              <a {...links.allEntities({ eaRiskLevels: 'Critical,High' })} css={blockLinkCss}>
                <EuiFlexGroup gutterSize="s" alignItems="baseline" responsive={false}>
                  <EuiFlexItem grow={false}>
                    <span
                      css={{
                        fontSize: 48,
                        lineHeight: 1.1,
                        fontWeight: euiTheme.font.weight.bold,
                        color: euiTheme.colors.textHeading,
                      }}
                    >
                      {now}
                    </span>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <ChangeIndicator value={change} title="Since yesterday" />
                  </EuiFlexItem>
                </EuiFlexGroup>
                <EuiText size="s" color="subdued">
                  {'High-risk entities'}
                </EuiText>
              </a>
            </EuiToolTip>
          </EuiFlexItem>
          <EuiFlexItem>
            <HighRiskTrendChart points={trend} />
          </EuiFlexItem>
        </EuiFlexGroup>
      </div>
      <EuiHorizontalRule margin="none" />
      <EuiFlexGroup gutterSize="none" responsive={false}>
        {RISK_LEVELS.map((level, i) => {
          const count = entities.filter((entity) => entity.level === level).length;
          return (
            <EuiFlexItem key={level}>
              <a
                {...links.allEntities({ eaRiskLevels: level })}
                css={css`
                  ${blockLinkCss};
                  margin: ${euiTheme.size.m} 0;
                  padding: 0 ${euiTheme.size.l};
                  border-left: ${i ? euiTheme.border.thin : 'none'};
                `}
              >
                <EuiHealth color={getRiskLevelColor(euiTheme, level)} textSize="xs">
                  {LEVEL_LABEL[level]}
                </EuiHealth>
                <EuiTitle size="s">
                  <div>{count}</div>
                </EuiTitle>
              </a>
            </EuiFlexItem>
          );
        })}
      </EuiFlexGroup>
    </EuiPanel>
  );
};

// ---------- Riskiest entities ----------

export const whyFacts = (entity: OverviewEntity): string[] => {
  const facts = [
    entity.alerts ? plural(entity.alerts, 'alert') : '',
    entity.watchlists[0] ?? '',
    entity.criticality === 'extreme_impact' || entity.criticality === 'high_impact'
      ? CRITICALITY_LEVEL_TITLE[entity.criticality]
      : '',
  ].filter(Boolean);
  return facts.length ? facts : [entity.type];
};

export const RiskiestEntitiesCard: React.FC<{
  queue: OverviewEntity[];
  /** Every entity, for the versions that sum them up; the card lists the queue. */
  entities?: OverviewEntity[];
  reviewed: Set<string>;
  links: OverviewLinks;
  onOpen: (entity: OverviewEntity) => void;
  onInvestigate: (entity: OverviewEntity) => void;
}> = ({ queue, reviewed, links, onOpen, onInvestigate }) => {
  const { euiTheme } = useEuiTheme();
  const rowCss = useRowCss();
  const done = queue.filter(({ id }) => reviewed.has(id)).length;
  const next = queue.find(({ id }) => !reviewed.has(id));
  const actionsCss = css`
    display: none;
    li:hover &,
    li:focus-within & {
      display: flex;
    }
  `;
  return (
    <OverviewCard
      title="Riskiest entities"
      description={
        <span title={`${done} of the ${queue.length} riskiest reviewed`}>
          <ReviewTrack
            levels={queue.map(({ level }) => level)}
            reviewed={queue.map(({ id }) => reviewed.has(id))}
          />
          <strong>{done}</strong>
          {` of ${queue.length} reviewed`}
        </span>
      }
      actions={
        next ? (
          <EuiButton size="s" iconType="play" {...links.riskLandscape({ entityId: next.id })}>
            {done ? 'Continue review' : 'Start review'}
          </EuiButton>
        ) : (
          <EuiButton size="s" color="success" iconType="checkCircleFill" {...links.riskLandscape()}>
            {'All reviewed'}
          </EuiButton>
        )
      }
      footer={
        <EuiLink {...links.riskLandscape({ mode: 'landscape' })}>
          <EuiIcon type="graphApp" size="s" css={{ marginRight: euiTheme.size.xs }} />
          {'Explore every entity on the landscape'}
        </EuiLink>
      }
    >
      <ol css={listCss}>
        {queue.slice(0, 6).map((entity) => {
          const facts = whyFacts(entity);
          return (
            <li key={entity.id}>
              <div css={rowCss} onClick={() => onOpen(entity)} role="presentation">
                <EuiAvatar
                  name={entity.type}
                  type="space"
                  size="m"
                  color={euiTheme.colors.backgroundBaseSubdued}
                  iconType={EntityIconByType[entity.type as EntityType]}
                  iconColor="primary"
                />
                <EuiFlexItem css={{ minWidth: 0 }}>
                  <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                    <EuiLink
                      className="eui-textTruncate"
                      color="text"
                      onClick={(event: React.MouseEvent) => {
                        event.stopPropagation();
                        onOpen(entity);
                      }}
                      title={`Open ${entity.name}`}
                    >
                      <EuiText size="s">
                        <strong>{entity.name}</strong>
                      </EuiText>
                    </EuiLink>
                    {reviewed.has(entity.id) && (
                      <EuiBadge color="success" iconType="checkCircleFill">
                        {'Reviewed'}
                      </EuiBadge>
                    )}
                  </EuiFlexGroup>
                  <EuiText size="xs" color="subdued" className="eui-textTruncate" title={facts.join(' · ')}>
                    {facts.join(' · ')}
                  </EuiText>
                </EuiFlexItem>
                <EuiFlexGroup gutterSize="xs" responsive={false} css={actionsCss}>
                  <EuiToolTip content="Investigate in timeline" disableScreenReaderOutput>
                    <EuiButtonIcon
                      iconType="timeline"
                      size="xs"
                      color="text"
                      aria-label={`Investigate ${entity.name}`}
                      onClick={(event: React.MouseEvent) => {
                        event.stopPropagation();
                        onInvestigate(entity);
                      }}
                    />
                  </EuiToolTip>
                  <EuiToolTip content="Show in the Risk landscape" disableScreenReaderOutput>
                    <EuiButtonIcon
                      iconType="graphApp"
                      size="xs"
                      color="text"
                      aria-label={`Show ${entity.name} in the Risk landscape`}
                      {...links.riskLandscape({ entityId: entity.id })}
                    />
                  </EuiToolTip>
                </EuiFlexGroup>
                <ChangeIndicator
                  value={entity.delta24h}
                  decimals={1}
                  title="Risk score change in the last 24 hours"
                />
                <div css={{ minWidth: 56, textAlign: 'right' }}>
                  <RiskScoreCell riskScore={entity.risk} />
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </OverviewCard>
  );
};

// ---------- Needs attention ----------

/** A row that leads nowhere: no pointer, no hover tint. */
const staticRowCss = css`
  cursor: default;
  &:hover,
  &:focus-within {
    background: transparent;
  }
`;

const INVESTIGATE_IN_RISK_GRAPH = 'Investigate in risk graph';

/** Shown on hover, at its own width, so it sits against the change and the count on the right. */
const rowActionsCss = css`
  display: none;
  flex-grow: 0;
  flex-shrink: 0;
  li:hover &,
  li:focus-within & {
    display: flex;
  }
`;

export const NeedsAttentionCard: React.FC<{
  signals: OverviewSignal[];
  entityCount: number;
  links: OverviewLinks;
}> = ({ signals, entityCount, links }) => {
  const { euiTheme } = useEuiTheme();
  const rowCss = useRowCss();
  const { numericMetricFont, signalNameLinks, signalRiskGraphAction } = useOverviewLayout();
  const { phrase } = useOverviewPeriod();
  // With linked names the row can't be a link itself, so it is a clickable block around one.
  const RowTag = signalNameLinks ? 'div' : 'a';
  const countFontCss = numericMetricFont ? getMetricFontCss(euiTheme) : undefined;
  return (
    <OverviewCard
      title="Needs attention"
      description={
        <>
          <strong>{entityCount}</strong>
          {` entities match a signal ${phrase ? 'in the selected period' : 'in the last 24h'}`}
        </>
      }
      actions={
        <EuiButton size="s" color="text" iconType="list" {...links.allEntities()}>
          {'Browse all entities'}
        </EuiButton>
      }
      footer={
        <EuiLink {...links.riskLandscape({ mode: 'landscape', show: 'attention' })}>
          <EuiIcon type="graphApp" size="s" css={{ marginRight: euiTheme.size.xs }} />
          {'See them on the landscape'}
        </EuiLink>
      }
    >
      <ul css={listCss}>
        {signals.map((signal) => {
          const linkProps = links.allEntities({ eaActiveTile: signal.id });
          // All entities can't be filtered by a signal that matches nothing or has no count.
          const isStatic = signalNameLinks && !signal.count;
          // The Risk graph on this signal's entities, opening on the first of them.
          const riskGraphLink =
            signalRiskGraphAction && signal.count
              ? links.riskLandscape({ set: signal.id })
              : undefined;
          return (
          <li key={signal.id}>
            <RowTag
              {...(isStatic
                ? {}
                : signalNameLinks
                ? { onClick: linkProps.onClick, role: 'presentation' }
                : { ...linkProps, title: 'Show them in All entities' })}
              css={[rowCss, isStatic && staticRowCss]}
              data-test-subj="eaOverviewSignalRow"
            >
              <EuiFlexItem>
                <EuiText size="s">
                  {isStatic ? (
                    <span
                      css={{ fontWeight: euiTheme.font.weight.medium }}
                      data-test-subj="eaOverviewSignalName"
                    >
                      {signal.title}
                    </span>
                  ) : signalNameLinks ? (
                    <EuiLink
                      href={linkProps.href}
                      onClick={(event: React.MouseEvent) => {
                        event.stopPropagation();
                        linkProps.onClick(event);
                      }}
                      title="Show them in All entities"
                      data-test-subj="eaOverviewSignalName"
                    >
                      {signal.title}
                    </EuiLink>
                  ) : (
                    <strong>{signal.title}</strong>
                  )}
                </EuiText>
                <EuiText size="xs" color="subdued">
                  {signal.description}
                </EuiText>
              </EuiFlexItem>
              {riskGraphLink && (
                <EuiFlexGroup
                  gutterSize="xs"
                  responsive={false}
                  css={rowActionsCss}
                  data-test-subj="eaOverviewSignalRowActions"
                >
                  <EuiToolTip content={INVESTIGATE_IN_RISK_GRAPH} disableScreenReaderOutput>
                    <EuiButtonIcon
                      iconType={GraphIcon}
                      size="xs"
                      color="text"
                      aria-label={`${INVESTIGATE_IN_RISK_GRAPH}: ${signal.title}`}
                      data-test-subj="eaOverviewSignalInvestigateInRiskGraph"
                      href={riskGraphLink.href}
                      onClick={(event: React.MouseEvent) => {
                        // The row around it leads to All entities.
                        event.stopPropagation();
                        riskGraphLink.onClick(event);
                      }}
                    />
                  </EuiToolTip>
                </EuiFlexGroup>
              )}
              {signal.isLoading ? (
                <EuiLoadingSpinner size="m" />
              ) : signal.count == null ? (
                <EuiToolTip content={signal.unavailable}>
                  <EuiText size="s" color="subdued" tabIndex={0}>
                    {'N/A'}
                  </EuiText>
                </EuiToolTip>
              ) : (
                <>
                  <ChangeIndicator
                    value={signal.delta}
                    title={phrase ? 'Change vs. previous period' : 'Change vs. previous 24 hours'}
                  />
                  <EuiTitle size="s">
                    <span
                      data-test-subj="eaOverviewSignalCount"
                      css={{
                        ...countFontCss,
                        minWidth: 32,
                        textAlign: 'right',
                        color: signal.count ? undefined : euiTheme.colors.textSubdued,
                      }}
                    >
                      {signal.count}
                    </span>
                  </EuiTitle>
                </>
              )}
            </RowTag>
          </li>
          );
        })}
      </ul>
    </OverviewCard>
  );
};

// ---------- Where risk concentrates: watchlists and asset criticality ----------

interface ConcentrationRow {
  key: string;
  label: string;
  dot?: string;
  href?: ReturnType<OverviewLinks['allEntities']>;
  /** All entities filtered by this row, and by any filters given on top of it. */
  getLink?: (filters?: LinkParams) => ReturnType<OverviewLinks['allEntities']>;
  members: OverviewEntity[];
  empty: string;
  noun: [string, string?];
}

/** The same for every row, so that the bars line up down the panel. */
const DISTRIBUTION_BAR_WIDTH = 144;

const countHighRisk = (entities: OverviewEntity[]) =>
  entities.filter(({ level }) => isHighRisk(level)).length;

/**
 * Entities by risk level in the distribution bar of the entity flyout's Alerts section, at that
 * bar's own height and in the risk level colours. Hovering a part shows its count and level; the labels may spill over the
 * rows around. Clicking a part opens All entities filtered by the row and that risk level.
 */
const RiskDistributionBar: React.FC<{
  members: OverviewEntity[];
  getLink?: ConcentrationRow['getLink'];
}> = ({ members, getLink }) => {
  const { euiTheme } = useEuiTheme();
  const stats = useMemo(
    () =>
      RISK_LEVELS.map((level) => ({
        key: level,
        label: LEVEL_LABEL[level],
        color: getRiskLevelColor(euiTheme, level),
        count: members.filter((entity) => entity.level === level).length,
        // The bar calls this with the click, or with nothing for Enter and Space.
        filter:
          getLink &&
          ((event?: React.MouseEvent) => {
            // The row around the bar opens All entities for the row alone.
            event?.stopPropagation();
            getLink({ eaRiskLevels: level }).onClick(
              event ?? ({ preventDefault: () => {} } as React.MouseEvent)
            );
          }),
      })).filter(({ count }) => count > 0),
    [members, euiTheme, getLink]
  );
  return (
    <div
      css={{
        flex: `0 0 ${DISTRIBUTION_BAR_WIDTH}px`,
        // Only the bar's parts react to the pointer, not the space their labels show up in.
        '[data-test-subj^="eaOverviewRiskDistribution__"] > div': { pointerEvents: 'none' },
      }}
    >
      <DistributionBar stats={stats} hideLastTooltip data-test-subj="eaOverviewRiskDistribution" />
    </div>
  );
};

const ConcentrationList: React.FC<{ rows: ConcentrationRow[] }> = ({ rows }) => {
  const rowCss = useRowCss();
  const { euiTheme } = useEuiTheme();
  const { riskDistributionBars } = useOverviewLayout();
  const max = Math.max(1, ...rows.map(({ members }) => members.length));
  if (riskDistributionBars) {
    return (
      <ul css={listCss}>
        {rows.map(({ key, label, dot, getLink, members }) => {
          // As the Needs attention rows: a clickable block around the name, which is the link.
          const linkProps = getLink?.();
          // After the name, how many entities the row has; the bar splits them by risk level.
          const total = (
            <EuiTextColor color="subdued" data-test-subj="eaOverviewRiskRowTotal">
              {` (${members.length})`}
            </EuiTextColor>
          );
          const name = linkProps ? (
            <EuiLink
              href={linkProps.href}
              onClick={(event: React.MouseEvent) => {
                event.stopPropagation();
                linkProps.onClick(event);
              }}
              title="Show them in All entities"
              data-test-subj="eaOverviewRiskRowName"
            >
              {label}
            </EuiLink>
          ) : (
            <span
              css={{ fontWeight: euiTheme.font.weight.medium }}
              data-test-subj="eaOverviewRiskRowName"
            >
              {label}
            </span>
          );
          return (
            <li key={key}>
              <div
                {...(linkProps && { onClick: linkProps.onClick, role: 'presentation' })}
                css={[rowCss, { minHeight: 44 }, !linkProps && staticRowCss]}
                data-test-subj="eaOverviewRiskRow"
              >
                <EuiFlexItem css={{ minWidth: 0 }}>
                  {dot ? (
                    <EuiHealth color={dot} textSize="s">
                      <span css={{ whiteSpace: 'nowrap' }}>
                        {name}
                        {total}
                      </span>
                    </EuiHealth>
                  ) : (
                    <EuiText size="s" className="eui-textTruncate" title={label}>
                      {name}
                      {total}
                    </EuiText>
                  )}
                </EuiFlexItem>
                <RiskDistributionBar members={members} getLink={getLink} />
              </div>
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <ul css={listCss}>
      {rows.map(({ key, label, dot, href, members, empty, noun }) => {
        const { critical, high, total } = countByLevel(members);
        const note =
          critical || high ? (
            <>
              {critical > 0 && (
                <>
                  <strong>{critical}</strong>
                  {' critical'}
                </>
              )}
              {critical > 0 && high > 0 && ' · '}
              {high > 0 && (
                <>
                  <strong>{high}</strong>
                  {' high'}
                </>
              )}
            </>
          ) : (
            <span>{total ? 'none at high risk' : empty}</span>
          );
        return (
          <li key={key}>
            <a
              {...href}
              css={[rowCss, { minHeight: 44 }]}
              title={`${label}: ${plural(total, ...noun)} — show them in All entities`}
            >
              <EuiFlexItem css={{ minWidth: 0 }}>
                {dot ? (
                  <EuiHealth color={dot} textSize="s">
                    <strong>{label}</strong>
                  </EuiHealth>
                ) : (
                  <EuiText size="s">
                    <strong>{label}</strong>
                  </EuiText>
                )}
              </EuiFlexItem>
              <ConcentrationBar count={total} max={max} critical={critical} high={high} />
              <EuiText size="xs" color={critical || high ? 'default' : 'subdued'} css={{ minWidth: 110, textAlign: 'right' }}>
                {note}
              </EuiText>
            </a>
          </li>
        );
      })}
    </ul>
  );
};

export const WatchlistsCard: React.FC<{
  entities: OverviewEntity[];
  watchlists: Array<{ id?: string; name: string }>;
  links: OverviewLinks;
  onCreate: () => void;
}> = ({ entities, watchlists, links, onCreate }) => {
  const { riskDistributionBars } = useOverviewLayout();
  const members = entities.filter((entity) =>
    watchlists.some(({ name }) => entity.watchlists.includes(name))
  );
  const rows = watchlists.map(({ id, name }) => ({
    key: id ?? name,
    label: name,
    href: id ? links.allEntities({ eaWatchlists: id }) : undefined,
    getLink: id
      ? (filters?: LinkParams) => links.allEntities({ eaWatchlists: id, ...filters })
      : undefined,
    members: entities.filter((entity) => entity.watchlists.includes(name)),
    empty: 'no members yet',
    noun: ['member'] as [string],
  }));
  return (
  <OverviewCard
    title="Watchlists"
    description={
      !riskDistributionBars ? (
        'Members, and how many of them are high risk'
      ) : members.length ? (
        `${countHighRisk(members)} of ${members.length} members are critical- or high-risk`
      ) : (
        'Members and how many of them are critical- or high-risk'
      )
    }
    actions={
      <EuiButton size="s" color="text" iconType="plus" onClick={onCreate}>
        {'Create watchlist'}
      </EuiButton>
    }
  >
    <ConcentrationList
      rows={
        // The watchlists with the most members at high risk lead.
        riskDistributionBars
          ? [...rows].sort(
              (a, b) =>
                countHighRisk(b.members) - countHighRisk(a.members) ||
                b.members.length - a.members.length
            )
          : rows
      }
    />
  </OverviewCard>
  );
};

export const AssetCriticalityCard: React.FC<{
  entities: OverviewEntity[];
  links: OverviewLinks;
}> = ({ entities, links }) => {
  const { euiTheme } = useEuiTheme();
  const { riskDistributionBars } = useOverviewLayout();
  // The assets that matter most: where high risk is the most urgent.
  const important = entities.filter(
    ({ criticality }) => criticality === 'extreme_impact' || criticality === 'high_impact'
  );
  return (
    <OverviewCard
      title="Asset criticality"
      description={
        riskDistributionBars && important.length ? (
          `${countHighRisk(important)} of ${
            important.length
          } high- and extreme-impact entities are critical- or high-risk`
        ) : (
          'The more an asset matters, the more its risk weighs'
        )
      }
      actions={
        <EuiButton
          size="s"
          color="text"
          iconType="gear"
          {...(riskDistributionBars ? links.settingsTab('asset_criticality') : links.settings())}
        >
          {riskDistributionBars ? 'Assign' : 'Manage'}
        </EuiButton>
      }
    >
      <ConcentrationList
        rows={CRITICALITY_LEVELS.map((level: CriticalityLevelWithUnassigned) => ({
          key: level,
          label: CRITICALITY_LEVEL_TITLE[level],
          dot: getCriticalityLevelColor(euiTheme, level),
          href: links.allEntities({ eaAssetCriticality: level }),
          getLink: (filters) => links.allEntities({ eaAssetCriticality: level, ...filters }),
          members: entities.filter((entity) => entity.criticality === level),
          empty: 'none',
          noun: ['entity', 'entities'],
        }))}
      />
    </OverviewCard>
  );
};

// ---------- Coverage ----------

/** Coverage strip: the horizontal padding of an xs empty button. */
const COVERAGE_ACTION_INSET = 6;

/** Coverage strip: how many data sources show as icons before the rest fold into "+N". */
const MAX_SHOWN_SOURCES = 4;

const SOURCE_ICON: Record<string, string> = {
  Endpoint: 'logoSecurity',
  AD: 'logoWindows',
  'Entra ID': 'logoAzure',
  Network: 'globe',
};

export const CoverageStrip: React.FC<{
  data: OverviewData;
  links: OverviewLinks;
  engineRanAt: number;
}> = ({ data, links, engineRanAt }) => {
  const { euiTheme } = useEuiTheme();
  const { panelPadding, subduedCoverage, coverageActions } = useOverviewLayout();
  // On the Entity analytics pages: the integrations that feed entities.
  const addIntegrations = useAddIntegrationsUrl();
  const { entities, recordCount } = data;
  const unscored = entities.filter(({ level }) => level === 'Unknown').length;
  const sources = Array.from(new Set(entities.flatMap((entity) => entity.sources)));
  const minutesAgo = Math.max(1, Math.round((Date.now() - engineRanAt) / 60_000));
  // The sources with a logo lead; past the first few they fold into "+N", as in the Entities table.
  const sortedSources = [...sources].sort(
    (a, b) => Number(Boolean(SOURCE_ICON[b])) - Number(Boolean(SOURCE_ICON[a]))
  );
  const shownSources = coverageActions ? sortedSources.slice(0, MAX_SHOWN_SOURCES) : sources;
  const moreSources = coverageActions ? sortedSources.slice(MAX_SHOWN_SOURCES) : [];
  const action = (
    label: string,
    link: { href?: string; onClick: React.MouseEventHandler },
    iconType = 'gear'
  ) => (
    <EuiButtonEmpty
      size="xs"
      color="text"
      iconType={iconType}
      href={link.href}
      onClick={link.onClick}
    >
      {label}
    </EuiButtonEmpty>
  );
  const cells: Array<[string, React.ReactNode, React.ReactNode]> = [
    [
      'Risk scoring',
      `${entities.length - unscored} of ${entities.length} entities scored`,
      coverageActions ? (
        action('Configure risk scoring', links.settingsTab('risk_score'))
      ) : unscored ? (
        <EuiLink {...links.allEntities({ eaRiskLevels: 'Unknown' })}>
          {`${unscored} without a score`}
        </EuiLink>
      ) : (
        'Every entity has a score'
      ),
    ],
    [
      'Entity resolution',
      `${recordCount} records → ${entities.length} entities`,
      coverageActions
        ? action('Resolve entities', links.settingsTab('entity_resolution'))
        : `${plural(recordCount - entities.length, 'record')} resolved as aliases`,
    ],
    [
      'Risk engine',
      `Ran ${plural(minutesAgo, 'minute')} ago`,
      coverageActions ? (
        action('Check engine status', links.settingsTab('status'))
      ) : (
        <>
          {'Runs every hour · '}
          <EuiLink {...links.settings()}>{'Settings'}</EuiLink>
        </>
      ),
    ],
    [
      'Data sources',
      <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center">
        {shownSources.map((source) => (
          <EuiToolTip key={source} content={source}>
            {SOURCE_ICON[source] ? (
              <EuiIcon type={SOURCE_ICON[source]} tabIndex={0} aria-label={source} />
            ) : (
              <EuiAvatar name={source} size="s" type="space" color="subdued" />
            )}
          </EuiToolTip>
        ))}
        {moreSources.length > 0 && (
          <EuiToolTip position="top" title="Additional data sources" content={moreSources.join(', ')}>
            <EuiBadge
              color="hollow"
              tabIndex={0}
              title=""
              aria-label={`${moreSources.length} more`}
              data-test-subj="eaOverviewMoreSources"
            >
              {`+${moreSources.length}`}
            </EuiBadge>
          </EuiToolTip>
        )}
      </EuiFlexGroup>,
      coverageActions
        ? // The icon of "Add integrations" in the app header's menu.
          action('Add integrations', addIntegrations, 'indexOpen')
        : `${plural(sources.length, 'integration')} feed entities`,
    ],
  ];
  return (
    <EuiPanel
      hasBorder={!subduedCoverage}
      color={subduedCoverage ? 'subdued' : 'plain'}
      paddingSize="none"
      component="section"
      aria-label="Coverage"
    >
      <EuiFlexGroup gutterSize="none" responsive={false}>
        {cells.map(([label, value, sub], i) => (
          <EuiFlexItem
            key={label}
            css={{
              padding: panelPadding,
              borderLeft: i ? euiTheme.border.thin : 'none',
              // Four cells of the same width, each on one line. The first one has no divider, so
              // it gets an invisible one: the dividers count towards the widths.
              ...(coverageActions && {
                flex: '1 1 0',
                minWidth: 0,
                whiteSpace: 'nowrap',
                ...(!i && { borderLeft: `${euiTheme.border.width.thin} solid transparent` }),
              }),
            }}
          >
            <EuiText size="xs" color="subdued">
              {label}
            </EuiText>
            <EuiText size="s" css={{ margin: `${euiTheme.size.xs} 0` }}>
              <strong>{value}</strong>
            </EuiText>
            {coverageActions ? (
              // Pulled left by the button's own inset, so its icon lines up with the text above.
              <div css={{ marginLeft: -COVERAGE_ACTION_INSET }}>{sub}</div>
            ) : (
              <EuiText size="xs" color="subdued">
                {sub}
              </EuiText>
            )}
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
    </EuiPanel>
  );
};
