/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiPanel,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { SuggestedBadge } from '../../../components/ui/ownership_evidence';
import { useOwnershipActions } from '../../../data/ownership/use_ownership';
import {
  nameKey,
  serviceNodeId,
  teamNodeId,
  type KnowledgeGraph,
  type KnowledgeNode,
} from './knowledge_graph';
import { getKindSingularLabel } from './kind_labels';
import { KIND_ICONS, useKindColors } from './kind_style';
import type { AskIntent } from './use_ask_nightshift';

const MAX_CARDS = 14;

export type Nudge =
  | { key: string; type: 'owner'; team: Team; service: string; investigations: number }
  | { key: string; type: 'team'; team: Team }
  | { key: string; type: 'page'; node: KnowledgeNode };

/**
 * What to ask people first: owners of services that have investigations, then teams, then the
 * rest of the suggestions and the wiki pages nobody has corroborated.
 */
export const buildNudges = (graph: KnowledgeGraph, teams: Team[]): Nudge[] => {
  const owners: Nudge[] = [];
  for (const team of teams) {
    for (const owned of team.services) {
      // The strip follows the filters: only ask about services that are on screen.
      if (owned.status === 'suggested' && graph.byId.has(serviceNodeId(owned.name))) {
        owners.push({
          key: `owner:${team.slug}:${owned.name}`,
          type: 'owner',
          team,
          service: owned.name,
          investigations: graph.byId.get(serviceNodeId(owned.name))?.investigations ?? 0,
        });
      }
    }
  }
  owners.sort(
    (a, b) =>
      (b.type === 'owner' ? b.investigations : 0) - (a.type === 'owner' ? a.investigations : 0)
  );
  const busy = owners.filter((nudge) => nudge.type === 'owner' && nudge.investigations > 0);
  const quiet = owners.filter((nudge) => nudge.type === 'owner' && nudge.investigations === 0);
  const suggestedTeams: Nudge[] = teams
    .filter((team) => team.status === 'suggested' && graph.byId.has(teamNodeId(team.slug)))
    .sort((a, b) => b.services.length - a.services.length)
    .map((team) => ({ key: `team:${team.slug}`, type: 'team', team }));
  const pages: Nudge[] = graph.nodes
    .filter(
      (node) => node.certainty === 'unconfirmed' && node.kind !== 'team' && node.kind !== 'service'
    )
    .map((node) => ({ key: `page:${node.id}`, type: 'page', node }));
  return [...busy, ...pages, ...suggestedTeams, ...quiet];
};

const Card = ({
  icon,
  color,
  children,
  actions,
  testSubj,
}: {
  icon: string;
  color: string;
  children: React.ReactNode;
  actions: React.ReactNode;
  testSubj: string;
}) => {
  const { euiTheme } = useEuiTheme();
  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="s"
      data-test-subj={testSubj}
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
          <EuiText size="s">{children}</EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap>
        {actions}
      </EuiFlexGroup>
    </EuiPanel>
  );
};

/** A strip of things to confirm or corroborate, always at the top of the knowledge page. */
export const ConfirmStrip = ({
  graph,
  teams,
  canManage,
  onSelect,
  onShowAll,
  onAsk,
}: {
  graph: KnowledgeGraph;
  teams: Team[];
  canManage: boolean;
  onSelect: (id: string) => void;
  onShowAll: () => void;
  onAsk?: (node: KnowledgeNode, intent?: AskIntent) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const colors = useKindColors();
  const { confirmService, updateTeam } = useOwnershipActions();
  const nudges = useMemo(() => buildNudges(graph, teams), [graph, teams]);

  if (nudges.length === 0) {
    return null;
  }

  const confirmLabel = i18n.translate('xpack.nightshift.knowledge.nudge.confirm', {
    defaultMessage: 'Confirm',
  });
  const strong = (text: string) => <strong>{text}</strong>;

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
              defaultMessage: 'Show on map',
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
        `}
      >
        {nudges.slice(0, MAX_CARDS).map((nudge) => {
          if (nudge.type === 'owner') {
            return (
              <Card
                key={nudge.key}
                icon={KIND_ICONS.service}
                color={colors.service}
                testSubj={`nightshiftKnowledgeNudge-owner-${nameKey(nudge.service)}`}
                actions={
                  <>
                    <EuiFlexItem grow={false}>
                      <SuggestedBadge team={nudge.team.slug} service={nudge.service} />
                    </EuiFlexItem>
                    {canManage ? (
                      <EuiFlexItem grow={false}>
                        <EuiButtonEmpty
                          size="xs"
                          iconType="check"
                          onClick={() =>
                            confirmService.mutate({ team: nudge.team.slug, service: nudge.service })
                          }
                        >
                          {confirmLabel}
                        </EuiButtonEmpty>
                      </EuiFlexItem>
                    ) : null}
                    <EuiFlexItem grow={false}>
                      <EuiButtonEmpty
                        size="xs"
                        color="text"
                        onClick={() => onSelect(serviceNodeId(nudge.service))}
                      >
                        {i18n.translate('xpack.nightshift.knowledge.nudge.review', {
                          defaultMessage: 'Review',
                        })}
                      </EuiButtonEmpty>
                    </EuiFlexItem>
                  </>
                }
              >
                <FormattedMessage
                  id="xpack.nightshift.knowledge.nudge.owner"
                  defaultMessage="Is {service} owned by {team}?"
                  values={{ service: strong(nudge.service), team: strong(nudge.team.name) }}
                />
                {nudge.investigations > 0 ? (
                  <EuiText size="xs" color="subdued">
                    <FormattedMessage
                      id="xpack.nightshift.knowledge.nudge.ownerInvestigations"
                      defaultMessage="{count, plural, one {# investigation} other {# investigations}}"
                      values={{ count: nudge.investigations }}
                    />
                  </EuiText>
                ) : null}
              </Card>
            );
          }
          if (nudge.type === 'team') {
            return (
              <Card
                key={nudge.key}
                icon={KIND_ICONS.team}
                color={colors.team}
                testSubj={`nightshiftKnowledgeNudge-team-${nudge.team.slug}`}
                actions={
                  <>
                    <EuiFlexItem grow={false}>
                      <SuggestedBadge team={nudge.team.slug} />
                    </EuiFlexItem>
                    {canManage ? (
                      <EuiFlexItem grow={false}>
                        <EuiButtonEmpty
                          size="xs"
                          iconType="check"
                          onClick={() =>
                            updateTeam.mutate({
                              slug: nudge.team.slug,
                              body: { status: 'confirmed' },
                            })
                          }
                        >
                          {confirmLabel}
                        </EuiButtonEmpty>
                      </EuiFlexItem>
                    ) : null}
                    <EuiFlexItem grow={false}>
                      <EuiButtonEmpty
                        size="xs"
                        color="text"
                        onClick={() => onSelect(teamNodeId(nudge.team.slug))}
                      >
                        {i18n.translate('xpack.nightshift.knowledge.nudge.review', {
                          defaultMessage: 'Review',
                        })}
                      </EuiButtonEmpty>
                    </EuiFlexItem>
                  </>
                }
              >
                <FormattedMessage
                  id="xpack.nightshift.knowledge.nudge.team"
                  defaultMessage="Is {team} a real team?"
                  values={{ team: strong(nudge.team.name) }}
                />
                <EuiText size="xs" color="subdued">
                  <FormattedMessage
                    id="xpack.nightshift.knowledge.nudge.teamServices"
                    defaultMessage="{count, plural, one {# service} other {# services}}"
                    values={{ count: nudge.team.services.length }}
                  />
                </EuiText>
              </Card>
            );
          }
          return (
            <Card
              key={nudge.key}
              icon={KIND_ICONS[nudge.node.kind]}
              color={colors[nudge.node.kind]}
              testSubj={`nightshiftKnowledgeNudge-page-${nudge.node.id}`}
              actions={
                <>
                  {onAsk ? (
                    <EuiFlexItem grow={false}>
                      <EuiButtonEmpty
                        size="xs"
                        iconType="sparkles"
                        onClick={() => onAsk(nudge.node, 'corroborate')}
                      >
                        {i18n.translate('xpack.nightshift.knowledge.nudge.corroborate', {
                          defaultMessage: 'Corroborate',
                        })}
                      </EuiButtonEmpty>
                    </EuiFlexItem>
                  ) : null}
                  <EuiFlexItem grow={false}>
                    <EuiButtonEmpty size="xs" color="text" onClick={() => onSelect(nudge.node.id)}>
                      {i18n.translate('xpack.nightshift.knowledge.nudge.review', {
                        defaultMessage: 'Review',
                      })}
                    </EuiButtonEmpty>
                  </EuiFlexItem>
                </>
              }
            >
              <strong>{nudge.node.label}</strong>
              <EuiText size="xs" color="subdued">
                {getKindSingularLabel(nudge.node.kind)}
              </EuiText>
            </Card>
          );
        })}
      </div>
    </div>
  );
};
