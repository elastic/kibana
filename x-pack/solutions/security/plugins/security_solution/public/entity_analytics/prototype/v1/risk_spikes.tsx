/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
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
import { useKibana } from '../../../common/lib/kibana';
import { useAgentBuilderAvailability } from '../../../agent_builder/hooks/use_agent_builder_availability';
import {
  getRiskChange,
  isHighRisk,
  type OverviewEntity,
  type RiskLevelTrendPoint,
} from '../../pages/overview/overview_data';

const AI_SUMMARY = 'AI summary';
const INVESTIGATE_WITH_AI = 'Investigate with AI';
/** At most this many flags, so they stay the exception on the chart. */
const MAX_SPIKES = 3;
/** How long the summary stays after the pointer leaves, to let it travel from flag to summary. */
const CLOSE_DELAY_MS = 250;

/** A day on which the critical- and high-risk entities jumped. */
export interface RiskSpike {
  /** The day, as on the chart's x axis. */
  x: number;
  daysAgo: number;
  before: number;
  after: number;
  rise: number;
  /** The mean day-to-day change of the other days in the period. */
  typicalChange: number;
  isLargestRise: boolean;
  /** Who crossed into high or critical risk that day, biggest gain first. */
  movers: Array<{ entity: OverviewEntity; gain: number }>;
}

const highRisk = (point: RiskLevelTrendPoint) => point.Critical + point.High;

/**
 * The days worth a flag: a one-day rise in critical- and high-risk entities of 3 or more that is
 * also at least a quarter more than the day before. The biggest few, oldest first.
 */
export const getRiskSpikes = (
  entities: OverviewEntity[],
  trend: RiskLevelTrendPoint[]
): RiskSpike[] => {
  const totals = trend.map(highRisk);
  const changes = totals.slice(1).map((total, i) => total - totals[i]);
  const largestRise = Math.max(0, ...changes);
  const scoreOn = (entity: OverviewEntity, daysAgo: number) =>
    entity.risk - getRiskChange(entity, daysAgo);

  return changes
    .map((rise, i) => ({ index: i + 1, rise }))
    .filter(({ index, rise }) => rise >= Math.max(3, totals[index - 1] * 0.25))
    .sort((a, b) => b.rise - a.rise)
    .slice(0, MAX_SPIKES)
    .sort((a, b) => a.index - b.index)
    .map(({ index, rise }) => {
      const daysAgo = trend.length - 1 - index;
      const otherChanges = changes.filter((_, i) => i !== index - 1).map(Math.abs);
      return {
        x: trend[index].x,
        daysAgo,
        before: totals[index - 1],
        after: totals[index],
        rise,
        typicalChange: otherChanges.length
          ? otherChanges.reduce((sum, change) => sum + change, 0) / otherChanges.length
          : 0,
        isLargestRise: rise === largestRise,
        movers: entities
          .filter(({ level }) => level !== 'Unknown')
          .map((entity) => ({
            entity,
            now: scoreOn(entity, daysAgo),
            dayBefore: scoreOn(entity, daysAgo + 1),
          }))
          .filter(
            ({ now, dayBefore }) =>
              isHighRisk(getRiskLevel(now)) && !isHighRisk(getRiskLevel(dayBefore))
          )
          .map(({ entity, now, dayBefore }) => ({ entity, gain: now - dayBefore }))
          .sort((a, b) => b.gain - a.gain),
      };
    });
};

const formatDay = (spike: RiskSpike, options: Intl.DateTimeFormatOptions) =>
  new Date(spike.x).toLocaleDateString(i18n.getLocale(), options);

const getDayLabel = (spike: RiskSpike) =>
  spike.daysAgo === 0 ? 'Today' : formatDay(spike, { month: 'short', day: 'numeric' });

const getSharedWatchlist = (spike: RiskSpike) => {
  const counts = new Map<string, number>();
  spike.movers.forEach(({ entity }) =>
    entity.watchlists.forEach((name) => counts.set(name, (counts.get(name) ?? 0) + 1))
  );
  const [name, count] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [];
  return name && count >= 2 ? { name, count } : undefined;
};

/** The chat's opening message: the facts of the spike and what to find out. */
const getPrompt = (spike: RiskSpike) => {
  const day = formatDay(spike, { year: 'numeric', month: 'long', day: 'numeric' });
  const movers = spike.movers
    .map(
      ({ entity, gain }) =>
        `- ${entity.name} (${entity.type}), risk score up ${gain.toFixed(1)} points that day`
    )
    .join('\n');
  return `Investigate a spike in entity risk.

On ${day}, critical- and high-risk entities rose from ${spike.before} to ${spike.after} in one day.${
    movers ? `\n\nEntities that crossed into high or critical risk that day:\n${movers}` : ''
  }

Explain what drove the rise, what these entities have in common, and what to check first. Respond in markdown.`;
};

/** A templated read of the spike: what happened, then why it stands out. */
const SpikeSummary: React.FC<{
  spike: RiskSpike;
  onOpen?: (entity: OverviewEntity) => void;
}> = ({ spike, onOpen }) => {
  const { movers, rise, typicalChange } = spike;
  const named = movers.slice(0, 2);
  const watchlist = getSharedWatchlist(spike);
  const ratio = typicalChange > 0 ? rise / typicalChange : 0;

  return (
    <>
      <p>
        <strong>{'What happened: '}</strong>
        {`critical- and high-risk entities rose from ${spike.before} to `}
        <strong>{spike.after}</strong>
        {spike.daysAgo === 0 ? ' today' : ` on ${getDayLabel(spike)}`}
        {'. '}
        {named.length > 0 && (
          <>
            {named.map(({ entity }, i) => (
              <React.Fragment key={entity.id}>
                {i > 0 && (movers.length > 2 ? ', ' : ' and ')}
                <EuiLink
                  onClick={() => onOpen?.(entity)}
                  title={`Open ${entity.name}`}
                  data-test-subj="eaRiskSpikeEntity"
                >
                  {entity.name}
                </EuiLink>
              </React.Fragment>
            ))}
            {movers.length > 2 ? ` and ${movers.length - 2} more` : ''}
            {' crossed into high or critical risk.'}
          </>
        )}
      </p>
      <p>
        <strong>{'Why it’s a spike: '}</strong>
        {`+${rise} in one day`}
        {ratio >= 2
          ? ` is about ${Math.round(ratio)}× the usual daily change in this period`
          : ' is well above the usual daily change in this period'}
        {spike.isLargestRise ? ', and its largest one-day rise. ' : '. '}
        {watchlist ? (
          <>
            {`${watchlist.count} of the ${movers.length} entities are on the `}
            <strong>{watchlist.name}</strong>
            {' watchlist, which points to a shared cause.'}
          </>
        ) : movers.length > 0 ? (
          `${movers[0].entity.name} gained the most, ${movers[0].gain.toFixed(1)} points.`
        ) : null}
      </p>
    </>
  );
};

/**
 * The flag over a spike on the Risk posture chart. Hovering it (or focusing or clicking it) opens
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
        <span onMouseEnter={openOnHover} onMouseLeave={closeAfterHover}>
          <AiButton
            iconOnly
            variant="base"
            size="xs"
            iconType="sparkles"
            aria-label={label}
            aria-expanded={openedBy !== null}
            onClick={() => setOpenedBy((current) => (current === 'click' ? null : 'click'))}
            data-test-subj="eaRiskSpikeFlag"
          />
        </span>
      }
    >
      <div css={{ width: 320 }}>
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
          justifyContent="flexEnd"
          responsive={false}
          css={{ marginTop: euiTheme.size.s }}
        >
          <AiButton
            variant="empty"
            size="xs"
            iconType="sparkles"
            isDisabled={!agentBuilder || !isAgentChatExperienceEnabled}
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
