/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiPanel,
  EuiPopover,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { SuggestedBadge } from '../../../components/ui/ownership_evidence';
import { useOwnershipActions } from '../../../data/ownership/use_ownership';
import {
  UNOWNED_CLUSTER,
  nameKey,
  serviceNodeId,
  teamNodeId,
  type KnowledgeGraph,
  type KnowledgeNode,
} from './knowledge_graph';
import { getKindSingularLabel } from './kind_labels';
import { KIND_ICONS, useKindColors } from './kind_style';
import type { AskIntent } from './use_ask_nightshift';

/** Cards shown in the strip; the rest wait behind "N more". */
const MAX_CARDS = 8;
/** Rows in the "N more" popover. */
const MAX_MORE = 60;
/** Services named in a "no runbook" suggestion before "and N more". */
const MAX_NAMED = 5;

const RUNBOOK_KINDS = new Set(['runbook', 'decision_tree']);

export type Nudge =
  | { key: string; type: 'owner'; team: Team; service: string; investigations: number }
  | { key: string; type: 'team'; team: Team }
  | { key: string; type: 'page'; node: KnowledgeNode }
  | { key: string; type: 'noOwner'; node: KnowledgeNode }
  | { key: string; type: 'noRunbook'; team: Team; services: string[] };

const listNames = (names: string[]) =>
  names.length > MAX_NAMED
    ? i18n.translate('xpack.nightshift.knowledge.nudge.namesMore', {
        defaultMessage: '{names} and {count} more',
        values: { names: names.slice(0, MAX_NAMED).join(', '), count: names.length - MAX_NAMED },
      })
    : names.join(', ');

/** The drafted message for suggestions that need the agent rather than a click. */
export const nudgeMessage = (nudge: Nudge): string | undefined => {
  switch (nudge.type) {
    case 'noOwner':
      return i18n.translate('xpack.nightshift.knowledge.nudge.noOwnerMessage', {
        defaultMessage:
          'Find out which team owns the service "{service}" and record it in Nightshift ownership. Say where the evidence comes from.',
        values: { service: nudge.node.label },
      });
    case 'noRunbook':
      return i18n.translate('xpack.nightshift.knowledge.nudge.noRunbookMessage', {
        defaultMessage:
          'Write runbooks for the services owned by {team} that have none: {services}. Base each on what past investigations found.',
        values: { team: nudge.team.name, services: listNames(nudge.services) },
      });
    default:
      return undefined;
  }
};

export const nudgeText = (nudge: Nudge): string => {
  switch (nudge.type) {
    case 'owner':
      return i18n.translate('xpack.nightshift.knowledge.nudge.ownerText', {
        defaultMessage: 'Is {service} owned by {team}?',
        values: { service: nudge.service, team: nudge.team.name },
      });
    case 'team':
      return i18n.translate('xpack.nightshift.knowledge.nudge.teamText', {
        defaultMessage: 'Is {team} a real team?',
        values: { team: nudge.team.name },
      });
    case 'page':
      return nudge.node.label;
    case 'noOwner':
      return i18n.translate('xpack.nightshift.knowledge.nudge.noOwnerText', {
        defaultMessage: 'Nobody owns {service}',
        values: { service: nudge.node.label },
      });
    case 'noRunbook':
      return i18n.translate('xpack.nightshift.knowledge.nudge.noRunbookText', {
        defaultMessage:
          '{count, plural, one {# service} other {# services}} owned by {team} {count, plural, one {has} other {have}} no runbook',
        values: { count: nudge.services.length, team: nudge.team.name },
      });
  }
};

/**
 * What to ask about, drawn only from what is on screen. Things to confirm (owners of busy services,
 * unowned services, pages nobody corroborated) come before gaps (services without a runbook) and
 * the long tail of suggested owners.
 */
export const buildNudges = (graph: KnowledgeGraph, teams: Team[]): Nudge[] => {
  const owners: Array<Extract<Nudge, { type: 'owner' }>> = [];
  for (const team of teams) {
    for (const owned of team.services) {
      const service = graph.byId.get(serviceNodeId(owned.name));
      if (owned.status === 'suggested' && service) {
        owners.push({
          key: `owner:${team.slug}:${owned.name}`,
          type: 'owner',
          team,
          service: owned.name,
          investigations: service.investigations,
        });
      }
    }
  }
  owners.sort((a, b) => b.investigations - a.investigations);
  const busy = owners.filter((nudge) => nudge.investigations > 0);
  const quiet = owners.filter((nudge) => nudge.investigations === 0);

  const noOwner: Nudge[] = graph.nodes
    .filter(
      (node) =>
        node.kind === 'service' && node.cluster === UNOWNED_CLUSTER && node.investigations > 0
    )
    .sort((a, b) => b.investigations - a.investigations)
    .map((node) => ({ key: `noOwner:${node.id}`, type: 'noOwner', node }));

  const pages: Nudge[] = graph.nodes
    .filter(
      (node) => node.certainty === 'unconfirmed' && node.kind !== 'team' && node.kind !== 'service'
    )
    .map((node) => ({ key: `page:${node.id}`, type: 'page', node }));

  const noRunbook: Array<Extract<Nudge, { type: 'noRunbook' }>> = [];
  for (const team of teams) {
    if (!graph.byId.has(teamNodeId(team.slug))) {
      continue;
    }
    const uncovered = team.services
      .map((owned) => graph.byId.get(serviceNodeId(owned.name)))
      .filter((service): service is KnowledgeNode => service !== undefined)
      .filter(
        (service) =>
          ![...(graph.neighbours.get(service.id) ?? [])].some((id) =>
            RUNBOOK_KINDS.has(graph.byId.get(id)?.kind ?? '')
          )
      )
      .map((service) => service.label);
    if (uncovered.length > 0) {
      noRunbook.push({
        key: `noRunbook:${team.slug}`,
        type: 'noRunbook',
        team,
        services: [...new Set(uncovered.map((name) => name))].sort((a, b) =>
          nameKey(a).localeCompare(nameKey(b))
        ),
      });
    }
  }
  noRunbook.sort((a, b) => b.services.length - a.services.length);

  const suggestedTeams: Nudge[] = teams
    .filter((team) => team.status === 'suggested' && graph.byId.has(teamNodeId(team.slug)))
    .sort((a, b) => b.services.length - a.services.length)
    .map((team) => ({ key: `team:${team.slug}`, type: 'team', team }));

  return [...busy, ...noOwner, ...pages, ...noRunbook, ...suggestedTeams, ...quiet];
};

interface Handlers {
  canManage: boolean;
  onSelect: (id: string) => void;
  onAsk?: (node: KnowledgeNode, intent?: AskIntent) => void;
  onAskMessage?: (message: string) => void;
  confirmOwner: (team: string, service: string) => void;
  confirmTeam: (slug: string) => void;
}

/** The node a suggestion is about, opened by Review. */
const reviewTarget = (nudge: Nudge): string =>
  nudge.type === 'owner'
    ? serviceNodeId(nudge.service)
    : nudge.type === 'team' || nudge.type === 'noRunbook'
      ? teamNodeId(nudge.team.slug)
      : nudge.node.id;

/** The one thing to do about a suggestion. */
const PrimaryAction = ({ nudge, handlers }: { nudge: Nudge; handlers: Handlers }) => {
  const message = nudgeMessage(nudge);
  if (message !== undefined) {
    return handlers.onAskMessage ? (
      <EuiButtonEmpty
        size="xs"
        iconType="sparkles"
        onClick={() => handlers.onAskMessage!(message)}
        data-test-subj={`nightshiftKnowledgeNudgeAsk-${nudge.key}`}
      >
        {i18n.translate('xpack.nightshift.knowledge.nudge.ask', {
          defaultMessage: 'Ask Nightshift',
        })}
      </EuiButtonEmpty>
    ) : null;
  }
  if (nudge.type === 'page') {
    return handlers.onAsk ? (
      <EuiButtonEmpty
        size="xs"
        iconType="sparkles"
        onClick={() => handlers.onAsk!(nudge.node, 'corroborate')}
      >
        {i18n.translate('xpack.nightshift.knowledge.nudge.corroborate', {
          defaultMessage: 'Corroborate',
        })}
      </EuiButtonEmpty>
    ) : null;
  }
  if (!handlers.canManage) {
    return null;
  }
  return (
    <EuiButtonEmpty
      size="xs"
      iconType="check"
      onClick={() =>
        nudge.type === 'owner'
          ? handlers.confirmOwner(nudge.team.slug, nudge.service)
          : nudge.type === 'team'
            ? handlers.confirmTeam(nudge.team.slug)
            : undefined
      }
    >
      {i18n.translate('xpack.nightshift.knowledge.nudge.confirm', { defaultMessage: 'Confirm' })}
    </EuiButtonEmpty>
  );
};

const Card = ({ nudge, handlers }: { nudge: Nudge; handlers: Handlers }) => {
  const { euiTheme } = useEuiTheme();
  const colors = useKindColors();
  const kind =
    nudge.type === 'page' || nudge.type === 'noOwner'
      ? nudge.node.kind
      : nudge.type === 'owner'
        ? 'service'
        : 'team';
  const color =
    nudge.type === 'noOwner' || nudge.type === 'noRunbook' ? euiTheme.colors.warning : colors[kind];
  const icon = nudge.type === 'noRunbook' ? KIND_ICONS.runbook : KIND_ICONS[kind];
  const subtitle =
    nudge.type === 'page'
      ? getKindSingularLabel(nudge.node.kind)
      : nudge.type === 'owner' && nudge.investigations > 0
        ? i18n.translate('xpack.nightshift.knowledge.nudge.ownerInvestigations', {
            defaultMessage: '{count, plural, one {# investigation} other {# investigations}}',
            values: { count: nudge.investigations },
          })
        : nudge.type === 'noOwner'
          ? i18n.translate('xpack.nightshift.knowledge.nudge.ownerInvestigations', {
              defaultMessage: '{count, plural, one {# investigation} other {# investigations}}',
              values: { count: nudge.node.investigations },
            })
          : nudge.type === 'noRunbook'
            ? listNames(nudge.services)
            : nudge.type === 'team'
              ? i18n.translate('xpack.nightshift.knowledge.nudge.teamServices', {
                  defaultMessage: '{count, plural, one {# service} other {# services}}',
                  values: { count: nudge.team.services.length },
                })
              : undefined;

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="s"
      data-test-subj={`nightshiftKnowledgeNudge-${nudge.key}`}
      className={css`
        flex: 0 0 260px;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: ${euiTheme.size.xs};
        border-inline-start: 3px solid ${color};
      `}
    >
      <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiIcon type={icon} color={color} aria-hidden />
        </EuiFlexItem>
        <EuiFlexItem
          className={css`
            min-width: 0;
          `}
        >
          <EuiText size="s">
            <strong>{nudgeText(nudge)}</strong>
          </EuiText>
          {subtitle ? (
            <EuiText
              size="xs"
              color="subdued"
              className={css`
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
              `}
            >
              {subtitle}
            </EuiText>
          ) : null}
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap>
        {nudge.type === 'owner' ? (
          <EuiFlexItem grow={false}>
            <SuggestedBadge team={nudge.team.slug} service={nudge.service} />
          </EuiFlexItem>
        ) : nudge.type === 'team' ? (
          <EuiFlexItem grow={false}>
            <SuggestedBadge team={nudge.team.slug} />
          </EuiFlexItem>
        ) : null}
        <EuiFlexItem grow={false}>
          <PrimaryAction nudge={nudge} handlers={handlers} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="xs"
            color="text"
            onClick={() => handlers.onSelect(reviewTarget(nudge))}
          >
            {i18n.translate('xpack.nightshift.knowledge.nudge.review', {
              defaultMessage: 'Review',
            })}
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};

/** Suggestions for the current results, always at the top of the wiki. */
export const ConfirmStrip = ({
  graph,
  teams,
  canManage,
  onSelect,
  onShowAll,
  onAsk,
  onAskMessage,
}: {
  graph: KnowledgeGraph;
  teams: Team[];
  canManage: boolean;
  onSelect: (id: string) => void;
  onShowAll: () => void;
  onAsk?: (node: KnowledgeNode, intent?: AskIntent) => void;
  onAskMessage?: (message: string) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const { confirmService, updateTeam } = useOwnershipActions();
  const nudges = useMemo(() => buildNudges(graph, teams), [graph, teams]);

  if (nudges.length === 0) {
    return null;
  }

  const handlers: Handlers = {
    canManage,
    onSelect,
    onAsk,
    onAskMessage,
    confirmOwner: (team, service) => confirmService.mutate({ team, service }),
    confirmTeam: (slug) => updateTeam.mutate({ slug, body: { status: 'confirmed' } }),
  };
  const shown = nudges.slice(0, MAX_CARDS);
  const rest = nudges.slice(MAX_CARDS);

  return (
    <div data-test-subj="nightshiftKnowledgeNudges">
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="xxs">
            <h3>
              {i18n.translate('xpack.nightshift.knowledge.nudge.title', {
                defaultMessage: 'Needs your confirmation',
              })}
            </h3>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiBadge color="warning">{nudges.length.toLocaleString()}</EuiBadge>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiLink onClick={onShowAll} data-test-subj="nightshiftKnowledgeNudgesShowAll">
            {i18n.translate('xpack.nightshift.knowledge.nudge.showAll', {
              defaultMessage: 'Show low confidence',
            })}
          </EuiLink>
        </EuiFlexItem>
      </EuiFlexGroup>
      <div
        className={css`
          display: flex;
          gap: ${euiTheme.size.s};
          overflow-x: auto;
          padding: ${euiTheme.size.s} 0;
          align-items: stretch;
        `}
      >
        {shown.map((nudge) => (
          <Card key={nudge.key} nudge={nudge} handlers={handlers} />
        ))}
        {rest.length > 0 ? (
          <EuiPopover
            isOpen={isMoreOpen}
            closePopover={() => setIsMoreOpen(false)}
            anchorPosition="downRight"
            panelPaddingSize="s"
            button={
              <EuiButtonEmpty
                className={css`
                  block-size: 100%;
                `}
                onClick={() => setIsMoreOpen((open) => !open)}
                data-test-subj="nightshiftKnowledgeNudgesMore"
              >
                {i18n.translate('xpack.nightshift.knowledge.nudge.more', {
                  defaultMessage: '{count} more',
                  values: { count: rest.length.toLocaleString() },
                })}
              </EuiButtonEmpty>
            }
          >
            <div
              data-test-subj="nightshiftKnowledgeNudgesMoreList"
              className={css`
                inline-size: 420px;
                max-block-size: 420px;
                overflow-y: auto;
              `}
            >
              {rest.slice(0, MAX_MORE).map((nudge) => (
                <EuiFlexGroup
                  key={nudge.key}
                  gutterSize="s"
                  alignItems="center"
                  responsive={false}
                  className={css`
                    padding: ${euiTheme.size.xs} 0;
                    border-bottom: ${euiTheme.border.thin};
                  `}
                >
                  <EuiFlexItem
                    className={css`
                      min-width: 0;
                    `}
                  >
                    <EuiLink
                      onClick={() => {
                        setIsMoreOpen(false);
                        onSelect(reviewTarget(nudge));
                      }}
                    >
                      {nudgeText(nudge)}
                    </EuiLink>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <PrimaryAction nudge={nudge} handlers={handlers} />
                  </EuiFlexItem>
                </EuiFlexGroup>
              ))}
            </div>
          </EuiPopover>
        ) : null}
      </div>
    </div>
  );
};
