/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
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
import { FormattedRelative } from '@kbn/i18n-react';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { SuggestedBadge } from '../../../components/ui/ownership_evidence';
import { useOwnershipActions } from '../../../data/ownership/use_ownership';
import { useKibana } from '../../../hooks/use_kibana';
import { getKindLabel, getKindSingularLabel } from './kind_labels';
import {
  nameKey,
  type KnowledgeGraph,
  type KnowledgeNode,
  type KnowledgeNodeKind,
} from './knowledge_graph';
import { KIND_ICONS, useKindColors } from './kind_style';
import type { AskIntent } from './use_ask_nightshift';

const MAX_RESULTS = 40;
const MAX_LIST = 60;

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
  hiddenKinds,
  onToggleKind,
  results,
  query,
  onSelect,
}: {
  graph: KnowledgeGraph;
  hiddenKinds: Set<KnowledgeNodeKind>;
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
        const hidden = hiddenKinds.has(kind);
        return (
          <button
            key={kind}
            type="button"
            onClick={() => onToggleKind(kind)}
            aria-pressed={!hidden}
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

/** Everything about the selected node, with links to follow to its neighbours. */
export const NodeDetails = ({
  graph,
  node,
  teams,
  canManage,
  onSelect,
  onOpen,
  onClose,
  onAsk,
}: {
  graph: KnowledgeGraph;
  node: KnowledgeNode;
  teams: Team[];
  canManage: boolean;
  onSelect: (id: string) => void;
  onOpen: (node: KnowledgeNode) => void;
  onClose: () => void;
  onAsk?: (node: KnowledgeNode, intent?: AskIntent) => void;
}) => {
  const colors = useKindColors();
  const investigationUrl = useInvestigationUrl();
  const { application } = useKibana().services;
  const { confirmService, updateTeam } = useOwnershipActions();
  const neighbours = [...(graph.neighbours.get(node.id) ?? [])]
    .map((id) => graph.byId.get(id))
    .filter((candidate): candidate is KnowledgeNode => candidate !== undefined);
  const confirmed = node.certainty === 'confirmed';

  const team = node.teamSlug
    ? teams.find((candidate) => candidate.slug === node.teamSlug)
    : undefined;
  const owners = node.service
    ? teams.flatMap((candidate) =>
        candidate.services
          .filter((owned) => nameKey(owned.name) === nameKey(node.service!))
          .map((owned) => ({ team: candidate, owned }))
      )
    : [];
  const ownedServices = team
    ? [...team.services].sort(
        (a, b) =>
          Number(b.status === 'confirmed') - Number(a.status === 'confirmed') ||
          a.name.localeCompare(b.name)
      )
    : [];
  const otherNeighbours = neighbours.filter((neighbour) =>
    node.kind === 'team'
      ? neighbour.kind !== 'service'
      : node.kind === 'service'
        ? neighbour.kind !== 'team'
        : true
  );

  const confirmButton = (onConfirm: () => void, testSubj: string) =>
    canManage ? (
      <EuiButtonEmpty size="xs" iconType="check" onClick={onConfirm} data-test-subj={testSubj}>
        {i18n.translate('xpack.nightshift.knowledge.details.confirm', {
          defaultMessage: 'Confirm',
        })}
      </EuiButtonEmpty>
    ) : null;

  return (
    <div data-test-subj="nightshiftKnowledgeDetails">
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiIcon type={KIND_ICONS[node.kind]} color={colors[node.kind]} aria-hidden />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="xs" color="subdued">
            {getKindSingularLabel(node.kind)}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonIcon
            iconType="cross"
            onClick={onClose}
            aria-label={i18n.translate('xpack.nightshift.knowledge.details.close', {
              defaultMessage: 'Close',
            })}
            data-test-subj="nightshiftKnowledgeDetailsClose"
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiTitle size="s">
        <h3>{node.label}</h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          {confirmed ? (
            <EuiBadge color="success">{CONFIRMED}</EuiBadge>
          ) : node.certainty === 'learned' ? (
            <EuiBadge color="primary">{LEARNED}</EuiBadge>
          ) : node.kind === 'team' && node.teamSlug && team ? (
            <SuggestedBadge team={node.teamSlug} />
          ) : (
            <EuiBadge color="hollow">{NOT_CONFIRMED}</EuiBadge>
          )}
        </EuiFlexItem>
        {node.kind === 'team' && team && !confirmed
          ? confirmButton(
              () => updateTeam.mutate({ slug: team.slug, body: { status: 'confirmed' } }),
              'nightshiftKnowledgeConfirmTeam'
            )
          : null}
        {node.updatedAt ? (
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              <FormattedRelative value={node.updatedAt} />
            </EuiText>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
      {node.description ? (
        <>
          <EuiSpacer size="s" />
          <EuiText size="s" color="subdued">
            <p>{node.description}</p>
          </EuiText>
        </>
      ) : null}
      {node.conversationId ? (
        <>
          <EuiSpacer size="s" />
          <EuiText size="xs">
            <EuiIcon type="search" size="s" aria-hidden />{' '}
            <EuiLink href={investigationUrl(node.conversationId)}>
              {i18n.translate('xpack.nightshift.knowledge.details.foundBy', {
                defaultMessage: 'Found in an investigation',
              })}
            </EuiLink>
          </EuiText>
        </>
      ) : null}
      <EuiSpacer size="m" />
      <EuiFlexGroup gutterSize="s" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiButton
            size="s"
            iconType="document"
            onClick={() => onOpen(node)}
            data-test-subj="nightshiftKnowledgeOpen"
          >
            {i18n.translate('xpack.nightshift.knowledge.details.open', {
              defaultMessage: 'Open',
            })}
          </EuiButton>
        </EuiFlexItem>
        {onAsk ? (
          <EuiFlexItem grow={false}>
            <EuiButton
              size="s"
              fill
              iconType="sparkles"
              onClick={() => onAsk(node)}
              data-test-subj="nightshiftKnowledgeAsk"
            >
              {i18n.translate('xpack.nightshift.knowledge.details.ask', {
                defaultMessage: 'Ask Nightshift to update',
              })}
            </EuiButton>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>

      {node.kind === 'service' ? (
        <>
          <SectionTitle>
            {i18n.translate('xpack.nightshift.knowledge.details.owners', {
              defaultMessage: 'Owned by',
            })}
          </SectionTitle>
          {owners.length === 0 ? (
            <EuiText size="s" color="subdued">
              {i18n.translate('xpack.nightshift.knowledge.details.noOwner', {
                defaultMessage: 'No owner yet',
              })}
            </EuiText>
          ) : (
            owners.map(({ team: owner, owned }) => {
              const ownerNode = graph.byId.get(`team:${owner.slug}`);
              return ownerNode ? (
                <NodeRow
                  key={owner.slug}
                  node={ownerNode}
                  onSelect={onSelect}
                  trailing={
                    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
                      <EuiFlexItem grow={false}>
                        {owned.status === 'confirmed' ? (
                          <EuiBadge color="success">{CONFIRMED}</EuiBadge>
                        ) : (
                          <SuggestedBadge team={owner.slug} service={owned.name} />
                        )}
                      </EuiFlexItem>
                      {owned.status === 'suggested'
                        ? confirmButton(
                            () => confirmService.mutate({ team: owner.slug, service: owned.name }),
                            `nightshiftKnowledgeConfirmOwner-${owner.slug}`
                          )
                        : null}
                    </EuiFlexGroup>
                  }
                />
              ) : null;
            })
          )}
          <SectionTitle>
            {i18n.translate('xpack.nightshift.knowledge.details.investigations', {
              defaultMessage: 'Investigations',
            })}
          </SectionTitle>
          <EuiLink
            href={application.getUrlForApp(NIGHTSHIFT_APP_ID, {
              path: `/investigations?service=${encodeURIComponent(node.service ?? node.label)}&rangeFrom=now-90d`,
            })}
          >
            {i18n.translate('xpack.nightshift.knowledge.details.investigationCount', {
              defaultMessage:
                '{count, plural, =0 {None yet} one {# investigation} other {# investigations}}',
              values: { count: node.investigations },
            })}
          </EuiLink>
        </>
      ) : null}

      {node.kind === 'team' && team ? (
        <>
          <SectionTitle>
            {i18n.translate('xpack.nightshift.knowledge.details.services', {
              defaultMessage: 'Services ({count})',
              values: { count: ownedServices.length },
            })}
          </SectionTitle>
          {ownedServices.slice(0, MAX_LIST).map((owned) => {
            const serviceNode = graph.byId.get(`service:${nameKey(owned.name)}`);
            return serviceNode ? (
              <NodeRow
                key={owned.name}
                node={{
                  ...serviceNode,
                  certainty: owned.status === 'confirmed' ? 'confirmed' : 'unconfirmed',
                }}
                onSelect={onSelect}
                trailing={
                  owned.status === 'confirmed' ? (
                    <EuiBadge color="success">{CONFIRMED}</EuiBadge>
                  ) : (
                    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
                      <EuiFlexItem grow={false}>
                        <SuggestedBadge team={team.slug} service={owned.name} />
                      </EuiFlexItem>
                      {confirmButton(
                        () => confirmService.mutate({ team: team.slug, service: owned.name }),
                        `nightshiftKnowledgeConfirmService-${owned.name}`
                      )}
                    </EuiFlexGroup>
                  )
                }
              />
            ) : null;
          })}
          {ownedServices.length > MAX_LIST ? (
            <EuiLink onClick={() => onOpen(node)}>
              {i18n.translate('xpack.nightshift.knowledge.details.more', {
                defaultMessage: '{count} more',
                values: { count: ownedServices.length - MAX_LIST },
              })}
            </EuiLink>
          ) : null}
        </>
      ) : null}

      {otherNeighbours.length > 0 ? (
        <>
          <SectionTitle>
            {i18n.translate('xpack.nightshift.knowledge.details.connected', {
              defaultMessage: 'Connected',
            })}
          </SectionTitle>
          {otherNeighbours.slice(0, MAX_LIST).map((neighbour) => (
            <NodeRow
              key={neighbour.id}
              node={neighbour}
              onSelect={onSelect}
              trailing={
                <EuiText size="xs" color="subdued">
                  {getKindSingularLabel(neighbour.kind)}
                </EuiText>
              }
            />
          ))}
        </>
      ) : null}
    </div>
  );
};
