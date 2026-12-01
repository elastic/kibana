/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiPopover,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { AiButton } from '@kbn/shared-ux-ai-components';
import { getRiskLevel } from '../../../../common/entity_analytics/risk_engine/risk_levels';
import { CRITICALITY_LEVEL_TITLE } from '../../components/asset_criticality/translations';
import { useKibana } from '../../../common/lib/kibana';
import { useAgentBuilderAvailability } from '../../../agent_builder/hooks/use_agent_builder_availability';
import {
  getRiskChange,
  isHighRisk,
  type OverviewEntity,
  type RiskLevelTrendPoint,
} from '../../pages/overview/overview_data';

const SPIKE = 'Spike';
const AI_SUMMARY = 'AI summary';
const INVESTIGATE_WITH_AI = 'Investigate with AI';
/** At most this many flags, so they stay the exception on the chart. */
const MAX_SPIKES = 3;
/** How long the summary stays after the pointer leaves, to let it travel from flag to summary. */
const CLOSE_DELAY_MS = 250;

interface Mover {
  entity: OverviewEntity;
  /** Points its risk score gained over the rise. */
  gain: number;
}

/** A peak in the critical- and high-risk entities that stands out of the period. */
export interface RiskSpike {
  /** The day of the peak, as on the chart's x axis. */
  x: number;
  daysAgo: number;
  /** The count before the rise and at the peak. */
  before: number;
  after: number;
  /** The first day of the rise; the peak itself when it took one day. */
  startX: number;
  /** Who crossed into high or critical risk over the rise, biggest gain first. */
  movers: Mover[];
}

const highRisk = (point: RiskLevelTrendPoint) => point.Critical + point.High;

/**
 * The peaks worth a flag, the ones the eye picks out on the chart: a day higher than the one
 * before and not lower than the one after, at least 3 entities and 30% above the period's median.
 * The rise to a peak starts where the day-to-day climb (of 2 or more) starts. Oldest first.
 */
export const getRiskSpikes = (
  entities: OverviewEntity[],
  trend: RiskLevelTrendPoint[]
): RiskSpike[] => {
  const totals = trend.map(highRisk);
  const median = [...totals].sort((a, b) => a - b)[Math.floor(totals.length / 2)] ?? 0;
  const threshold = median + Math.max(3, median * 0.3);
  const scoreOn = (entity: OverviewEntity, daysAgo: number) =>
    entity.risk - getRiskChange(entity, daysAgo);

  return totals
    .map((total, index) => ({ total, index }))
    .filter(
      ({ total, index }) =>
        index > 0 &&
        total >= threshold &&
        total > totals[index - 1] &&
        (index === totals.length - 1 || total >= totals[index + 1])
    )
    .sort((a, b) => b.total - a.total)
    .slice(0, MAX_SPIKES)
    .sort((a, b) => a.index - b.index)
    .map(({ total, index }) => {
      let start = index - 1;
      while (start > 0 && totals[start] - totals[start - 1] >= 2) start--;
      const daysAgo = trend.length - 1 - index;
      const startDaysAgo = trend.length - 1 - start;
      return {
        x: trend[index].x,
        daysAgo,
        before: totals[start],
        after: total,
        startX: trend[start + 1].x,
        movers: entities
          .filter(({ level }) => level !== 'Unknown')
          .map((entity) => ({
            entity,
            atPeak: scoreOn(entity, daysAgo),
            atStart: scoreOn(entity, startDaysAgo),
          }))
          .filter(
            ({ atPeak, atStart }) =>
              isHighRisk(getRiskLevel(atPeak)) && !isHighRisk(getRiskLevel(atStart))
          )
          .map(({ entity, atPeak, atStart }) => ({ entity, gain: atPeak - atStart }))
          .sort((a, b) => b.gain - a.gain),
      };
    });
};

const formatDay = (x: number, options: Intl.DateTimeFormatOptions) =>
  new Date(x).toLocaleDateString(i18n.getLocale(), options);
const SHORT_DAY: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
const LONG_DAY: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'long', day: 'numeric' };

const getDayLabel = (spike: RiskSpike) =>
  spike.daysAgo === 0 ? 'Today' : formatDay(spike.x, SHORT_DAY);

/** "today", "on Nov 11", "between Nov 10 and Nov 11". */
const getWhen = (spike: RiskSpike, options = SHORT_DAY) => {
  const peak = spike.daysAgo === 0 ? 'today' : formatDay(spike.x, options);
  if (spike.startX !== spike.x) return `between ${formatDay(spike.startX, options)} and ${peak}`;
  return spike.daysAgo === 0 ? peak : `on ${peak}`;
};

// ---------- What is behind a spike ----------
//
// A risk score is built from the entity's alerts, then weighted by its watchlists and its asset
// criticality. So a spike in the posture has two kinds of causes: new activity (rules raising
// alerts on several entities at once) and changes in weighting (entities added to a watchlist, or
// given a higher criticality), which lift scores without anything new happening. The mock data
// has no history of either, so each entity's rise is attributed from what it is today: a big
// gain to alerts, a small one to its watchlist or criticality if it has one.

/** A gain this big takes alerts; the weightings move a score by less. */
const ALERT_GAIN = 8;

/** The mock data's detection rules by entity type (see `server/lib/entity_analytics/ea_vision/build_docs.ts`). */
const RULES: Record<OverviewEntity['type'], string[]> = {
  user: [
    'Mass file download from SharePoint',
    'Unusual LSASS memory access',
    'Login from impossible travel location',
    'Okta MFA push fatigue',
  ],
  host: [
    'Credential dumping tool detected',
    'Outbound connection to rare domain',
    'Malicious PowerShell execution',
    'Lateral movement via SMB',
  ],
  service: [
    'API token used from new ASN',
    'Unusual cloud API calls by service account',
    'Service account interactive logon',
  ],
};

const isRaisedCriticality = ({ criticality }: OverviewEntity) =>
  criticality === 'extreme_impact' || criticality === 'high_impact';

type Driver = 'alerts' | 'watchlist' | 'criticality';

const getDriver = ({ entity, gain }: Mover): Driver => {
  if (gain >= ALERT_GAIN && entity.alerts > 0) return 'alerts';
  if (entity.watchlists.length) return 'watchlist';
  return isRaisedCriticality(entity) ? 'criticality' : 'alerts';
};

/** The key most members share comes first. */
const groupBy = <T,>(items: T[], getKeys: (item: T) => string[]): Array<[string, T[]]> => {
  const counts = new Map<string, number>();
  items.forEach((item) =>
    getKeys(item).forEach((key) => counts.set(key, (counts.get(key) ?? 0) + 1))
  );
  const groups = new Map<string, T[]>();
  items.forEach((item) => {
    const [key] = getKeys(item).sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0));
    groups.set(key, [...(groups.get(key) ?? []), item]);
  });
  return [...groups].sort((a, b) => b[1].length - a[1].length);
};

interface SpikeCauses {
  /** The rules behind the alert-driven rises, and the entities they fired on. */
  alerts?: { rules: string[]; movers: Mover[] };
  /** Of the alert-driven entities, how many carry a weighting that lifts the same alerts. */
  amplified?: { total: number; onWatchlist: number; critical: number };
  /** The entities added to each watchlist. */
  watchlists: Array<[name: string, movers: Mover[]]>;
  /** The entities given each (high or extreme) criticality level. */
  criticality: Array<[level: string, movers: Mover[]]>;
  isAlertLed: boolean;
}

const getCauses = (spike: RiskSpike): SpikeCauses => {
  const by = (driver: Driver) => spike.movers.filter((mover) => getDriver(mover) === driver);
  const alerting = by('alerts');
  const onWatchlist = by('watchlist');
  const critical = by('criticality');

  // The rules of the entity type most of them are; two when they fired on several entities.
  const type = groupBy(alerting, ({ entity }) => [entity.type])[0]?.[0];
  const rules = type ? RULES[type as OverviewEntity['type']] : [];
  const first = spike.daysAgo % Math.max(1, rules.length);

  return {
    alerts: alerting.length
      ? {
          rules: [...rules.slice(first), ...rules.slice(0, first)].slice(
            0,
            alerting.length >= 3 ? 2 : 1
          ),
          movers: alerting,
        }
      : undefined,
    amplified:
      alerting.length >= 3
        ? {
            total: alerting.length,
            onWatchlist: alerting.filter(({ entity }) => entity.watchlists.length).length,
            critical: alerting.filter(({ entity }) => isRaisedCriticality(entity)).length,
          }
        : undefined,
    watchlists: groupBy(onWatchlist, ({ entity }) => [...entity.watchlists]),
    criticality: groupBy(critical, ({ entity }) => [CRITICALITY_LEVEL_TITLE[entity.criticality]]),
    isAlertLed: alerting.length > onWatchlist.length + critical.length,
  };
};

/** The chat's opening message: the facts of the spike and what to find out. */
const getPrompt = (spike: RiskSpike) => {
  const movers = spike.movers
    .map(
      ({ entity, gain }) =>
        `- ${entity.name} (${entity.type}), risk score up ${gain.toFixed(1)} points`
    )
    .join('\n');
  return `Investigate a spike in entity risk.

Critical- and high-risk entities rose from ${spike.before} to ${spike.after} ${getWhen(
    spike,
    LONG_DAY
  )}.${movers ? `\n\nEntities that crossed into high or critical risk:\n${movers}` : ''}

Explain what is behind the rise (new alerts, watchlist changes or asset criticality changes), what these entities have in common, and what to check first. Respond in markdown.`;
};

type OpenEntity = (entity: OverviewEntity) => void;

const EntityLink: React.FC<{ entity: OverviewEntity; onOpen?: OpenEntity }> = ({
  entity,
  onOpen,
}) => (
  <EuiLink
    onClick={() => onOpen?.(entity)}
    title={`Open ${entity.name}`}
    data-test-subj="eaRiskSpikeEntity"
  >
    {entity.name}
  </EuiLink>
);

/** One or two entities by name, more as a count. */
const Who: React.FC<{ movers: Mover[]; onOpen?: OpenEntity }> = ({ movers, onOpen }) =>
  movers.length > 2 ? (
    <>{`${movers.length} entities`}</>
  ) : (
    <>
      {movers.map(({ entity }, i) => (
        <React.Fragment key={entity.id}>
          {i > 0 && ' and '}
          <EntityLink entity={entity} onOpen={onOpen} />
        </React.Fragment>
      ))}
    </>
  );

const of = (count: number, total: number) =>
  count === total ? (total === 2 ? 'Both' : `All ${total}`) : `${count} of them`;

/** What happened, then what is behind it: new alerts, or a change in how entities are weighted. */
const SpikeSummary: React.FC<{ spike: RiskSpike; onOpen?: OpenEntity }> = ({ spike, onOpen }) => {
  const { movers } = spike;
  const { alerts, amplified, watchlists, criticality, isAlertLed } = getCauses(spike);
  const hasWeighting = watchlists.length + criticality.length > 0;

  const alertSentences = alerts && (
    <>
      {alerts.rules.map((rule, i) => (
        <React.Fragment key={rule}>
          {i > 0 && ' and '}
          <strong>{rule}</strong>
        </React.Fragment>
      ))}
      {' raised new alerts on '}
      <Who movers={alerts.movers} onOpen={onOpen} />
      {'. '}
      {amplified && amplified.onWatchlist + amplified.critical > 0 && (
        <>
          {amplified.onWatchlist > 0 &&
            `${of(amplified.onWatchlist, amplified.total)} ${
              amplified.onWatchlist === 1 ? 'is' : 'are'
            } on a watchlist`}
          {amplified.critical > 0 &&
            `${
              amplified.onWatchlist > 0
                ? ` and ${amplified.critical}`
                : of(amplified.critical, amplified.total)
            } ${amplified.critical === 1 ? 'has' : 'have'} high or extreme asset criticality`}
          {', which lifts their scores further. '}
        </>
      )}
    </>
  );
  const weightingSentences = (
    <>
      {watchlists.map(([name, added]) => (
        <React.Fragment key={name}>
          <Who movers={added} onOpen={onOpen} />
          {added.length === 1 ? ' was' : ' were'}
          {' added to the '}
          <strong>{name}</strong>
          {' watchlist. '}
        </React.Fragment>
      ))}
      {criticality.map(([level, raised]) => (
        <React.Fragment key={level}>
          <Who movers={raised} onOpen={onOpen} />
          {raised.length === 1 ? ' had its' : ' had their'}
          {' asset criticality raised to '}
          <strong>{level}</strong>
          {'. '}
        </React.Fragment>
      ))}
    </>
  );

  return (
    <>
      <p>
        <strong>{'What happened: '}</strong>
        {`critical- and high-risk entities rose from ${spike.before} to `}
        <strong>{spike.after}</strong>
        {` ${getWhen(spike)}. `}
        {movers.slice(0, 2).map(({ entity }, i) => (
          <React.Fragment key={entity.id}>
            {i > 0 && (movers.length > 2 ? ', ' : ' and ')}
            <EntityLink entity={entity} onOpen={onOpen} />
          </React.Fragment>
        ))}
        {movers.length > 2 ? ` and ${movers.length - 2} more` : ''}
        {movers.length > 0 && ' crossed into high or critical risk.'}
      </p>
      {movers.length > 0 && (
        <p data-test-subj="eaRiskSpikeCauses">
          <strong>{'What’s behind it: '}</strong>
          {isAlertLed ? (
            <>
              {hasWeighting ? 'mostly new alerts. ' : 'new alerts. '}
              {alertSentences}
              {weightingSentences}
            </>
          ) : (
            <>
              {alerts ? 'mostly changes' : 'changes'}
              {' in how entities are weighted, not new activity. '}
              {weightingSentences}
              {alertSentences}
            </>
          )}
        </p>
      )}
    </>
  );
};

/**
 * The "Spike" flag over a spike on the Risk posture chart. Hovering it (or clicking it) opens
 * an AI summary of that day, with a way on to the Agent Builder chat.
 */
export const RiskSpikeFlag: React.FC<{
  spike: RiskSpike;
  onOpen?: (entity: OverviewEntity) => void;
}> = ({ spike, onOpen }) => {
  const { euiTheme } = useEuiTheme();
  const { agentBuilder } = useKibana().services;
  const { isAgentChatExperienceEnabled } = useAgentBuilderAvailability();
  // A click keeps the summary open and moves focus into it; a hover does neither.
  const [openedBy, setOpenedBy] = useState<'hover' | 'click' | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelClose = useCallback(() => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  }, []);
  const openOnHover = useCallback(() => {
    cancelClose();
    setOpenedBy((current) => current ?? 'hover');
  }, [cancelClose]);
  const closeAfterHover = useCallback(() => {
    cancelClose();
    closeTimer.current = setTimeout(
      () => setOpenedBy((current) => (current === 'hover' ? null : current)),
      CLOSE_DELAY_MS
    );
  }, [cancelClose]);
  const close = useCallback(() => {
    cancelClose();
    setOpenedBy(null);
  }, [cancelClose]);
  useEffect(() => cancelClose, [cancelClose]);

  const day = getDayLabel(spike);
  const label = `${AI_SUMMARY} of the spike ${spike.daysAgo === 0 ? 'today' : `on ${day}`}`;
  const isChatAvailable = Boolean(agentBuilder) && isAgentChatExperienceEnabled;

  return (
    <EuiPopover
      isOpen={openedBy !== null}
      closePopover={close}
      anchorPosition="upCenter"
      panelPaddingSize="m"
      ownFocus={openedBy === 'click'}
      aria-label={label}
      panelProps={{
        onMouseEnter: openOnHover,
        onMouseLeave: closeAfterHover,
        'data-test-subj': 'eaRiskSpikeSummary',
      }}
      button={
        <span
          onMouseEnter={openOnHover}
          onMouseLeave={closeAfterHover}
          data-test-subj="eaRiskSpikeFlag"
        >
          <EuiBadge
            color="danger"
            iconType="flag"
            onClick={() => setOpenedBy((current) => (current === 'click' ? null : 'click'))}
            onClickAriaLabel={label}
            aria-expanded={openedBy !== null}
          >
            {SPIKE}
          </EuiBadge>
        </span>
      }
    >
      <div css={{ width: 340 }}>
        <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
          <EuiIcon type="sparkles" size="s" color={euiTheme.colors.textAssistance} aria-hidden />
          <EuiFlexItem>
            <EuiTitle size="xxs">
              <h3>{AI_SUMMARY}</h3>
            </EuiTitle>
          </EuiFlexItem>
          <EuiText size="xs" color="subdued">
            {day}
          </EuiText>
        </EuiFlexGroup>
        <EuiText size="xs" css={{ marginTop: euiTheme.size.s }}>
          <SpikeSummary
            spike={spike}
            onOpen={
              onOpen &&
              ((entity) => {
                close();
                onOpen(entity);
              })
            }
          />
        </EuiText>
        <EuiFlexGroup
          justifyContent="flexStart"
          responsive={false}
          css={{ marginTop: euiTheme.size.s }}
        >
          <AiButton
            variant="empty"
            size="xs"
            flush="left"
            iconType="sparkles"
            isDisabled={!isChatAvailable}
            onClick={() => {
              close();
              agentBuilder?.openChat({
                newConversation: true,
                initialMessage: getPrompt(spike),
                autoSendInitialMessage: false,
                sessionTag: 'security',
              });
            }}
            data-test-subj="eaRiskSpikeInvestigateWithAi"
          >
            {INVESTIGATE_WITH_AI}
          </AiButton>
        </EuiFlexGroup>
      </div>
    </EuiPopover>
  );
};
