/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiConfirmModal,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { useKibana } from '../../../hooks/use_kibana';
import { useOwnershipActions, useTeams } from '../../../data/ownership/use_ownership';
import { useCurrentUsername } from '../../../data/automations/use_automations';
import { SuggestedBadge } from '../../../components/ui/ownership_evidence';
import { useMemoryPage, useDeleteMemoryPage, useSetMemoryArchived } from '../memory/use_memory';
import { getSourceTaskPath } from '../memory/source_task';
import { useDecisionTree } from '../decision_trees/use_decision_trees';
import { contentWithoutDuplicateTitle } from '../page_markdown';
import {
  useArchiveWikiPage,
  useConfirmWikiPage,
  useRestoreWikiPage,
  useWikiPage,
  useWithdrawWikiConfirmation,
} from './use_wiki';
import { ServiceOwnerPanel } from './ownership_panel';
import { ServiceInvestigations } from './service_view';
import { getWikiStatusLabel } from './entity_type_labels';
import {
  EntryLayout,
  withoutLeadingTitle,
  type EntryAction,
  type EntryDetail,
} from './entry_layout';
import {
  nameKey,
  serviceNodeId,
  type KnowledgeGraph,
  type KnowledgeNode,
  type KnowledgeNodeKind,
} from './knowledge_graph';
import { getKindSingularLabel } from './kind_labels';
import { RUNBOOK_KINDS } from './facets';
import { ConfidenceIndicator } from './confidence_indicator';
import { useInvestigationInfo } from './use_investigation_infos';
import { FilterChip, type FilterActions } from './filter_chips';
import { useWindowWidth } from './use_element_width';

const percent = (value: number | undefined) =>
  value === undefined ? '—' : `${Math.round(value * 100)}%`;

const firstLine = (text: string | undefined, max = 220): string | undefined => {
  const line = text
    ?.split('\n')
    .map((candidate) => candidate.replace(/^[#>*\-\s]+/, '').trim())
    .find((candidate) => candidate.length > 0);
  if (!line) {
    return undefined;
  }
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

const unique = (values: Array<string | undefined>): string[] => [
  ...new Set(values.filter((value): value is string => Boolean(value))),
];

const isNotFound = (error: unknown) =>
  (error as { response?: { status?: number } })?.response?.status === 404 ||
  (error as { body?: { statusCode?: number } })?.body?.statusCode === 404;

type Pending = { kind: 'archive' | 'restore' | 'delete' } | undefined;

interface EntryFlyoutProps {
  graph: KnowledgeGraph;
  node: KnowledgeNode | undefined;
  onClose: () => void;
  onOpen: (node: KnowledgeNode) => void;
  onAsk?: (node: KnowledgeNode) => void;
  onAskMessage?: (message: string) => void;
  /** Narrows the list to this entry and what it links to. */
  onShowInList?: (node: KnowledgeNode) => void;
  /** Filters the wiki behind the flyout by a clicked value. */
  filters?: FilterActions;
  /** The entry this one was opened from, for the Back link. */
  backTo?: KnowledgeNode;
  onBack?: () => void;
  onFilterType?: (kind: KnowledgeNodeKind) => void;
}

/**
 * Every wiki entry opens here, beside the list or map. It reads the entry from its own store
 * (wiki page, memory or decision tree) and puts it in the one layout all entries share.
 */
/** What the list and filters beside the flyout need to stay usable. */
export const FLYOUT_LEFT_CONTENT = 420;
/** The page chrome (navigation and gutters) that is not content. */
const PAGE_CHROME = 380;

/**
 * About 40% of the window to start with, never so wide that the list beside it keeps under about
 * 420px. It can be dragged wider than that, up to the point the list is nearly gone, which is when
 * the related sections move into a column beside the content.
 */
export const flyoutWidths = (windowWidth: number) => {
  const size = Math.min(
    Math.round(windowWidth * 0.4),
    windowWidth - PAGE_CHROME - FLYOUT_LEFT_CONTENT
  );
  const maxWidth = Math.max(440, windowWidth - PAGE_CHROME - 220);
  return { size, maxWidth, minWidth: Math.min(520, size) };
};

export const EntryFlyout = ({ node, onClose, ...rest }: EntryFlyoutProps) => {
  const widths = flyoutWidths(useWindowWidth());
  return (
    <EuiFlyout
      type="push"
      size={widths.size}
      maxWidth={widths.maxWidth}
      resizable
      minWidth={widths.minWidth}
      pushMinBreakpoint="l"
      onClose={onClose}
      ownFocus={false}
      session="inherit"
      hasAnimation={false}
      aria-label={node?.label ?? 'Wiki'}
      data-test-subj="nightshiftKnowledgeReader"
      closeButtonProps={{ 'data-test-subj': 'nightshiftKnowledgeReaderClose' }}
    >
      {node ? (
        <EntryContent key={node.id} node={node} onClose={onClose} {...rest} />
      ) : (
        <EuiFlyoutBody>
          <EuiEmptyPrompt
            iconType="search"
            title={
              <h2>
                {i18n.translate('xpack.nightshift.knowledge.entry.notFound', {
                  defaultMessage: 'Entry not found',
                })}
              </h2>
            }
          />
        </EuiFlyoutBody>
      )}
    </EuiFlyout>
  );
};

/** A team's entry: the services it owns, what is known about each, and what is missing. */
const TeamBody = ({
  graph,
  team,
  canManage,
  onOpen,
}: {
  graph: KnowledgeGraph;
  team: Team;
  canManage: boolean;
  onOpen: (node: KnowledgeNode) => void;
}) => {
  const { euiTheme } = useEuiTheme();
  const { confirmService } = useOwnershipActions();
  const rows = team.services
    .map((owned) => {
      const service = graph.byId.get(serviceNodeId(owned.name));
      const linked = service
        ? [...(graph.neighbours.get(service.id) ?? [])]
            .map((id) => graph.byId.get(id))
            .filter(
              (node): node is KnowledgeNode =>
                node !== undefined && node.kind !== 'team' && node.kind !== 'service'
            )
        : [];
      return {
        owned,
        service,
        knowledge: linked.length,
        noRunbook: !linked.some((node) => RUNBOOK_KINDS.has(node.kind)),
        noAlert: !linked.some((node) => node.kind === 'alert'),
      };
    })
    .sort(
      (a, b) =>
        b.knowledge - a.knowledge || nameKey(a.owned.name).localeCompare(nameKey(b.owned.name))
    );
  const withKnowledge = rows.filter((row) => row.knowledge > 0).length;
  const withoutRunbook = rows.filter((row) => row.noRunbook).length;

  return (
    <div data-test-subj="nightshiftKnowledgeTeamBody">
      <EuiText size="s">
        <p>
          {i18n.translate('xpack.nightshift.knowledge.team.summary', {
            defaultMessage:
              'Owns {services, plural, one {# service} other {# services}}; {known} with knowledge, {gaps} without a runbook.',
            values: { services: rows.length, known: withKnowledge, gaps: withoutRunbook },
          })}
        </p>
      </EuiText>
      <EuiSpacer size="s" />
      <EuiTitle size="xxs">
        <h3>
          {i18n.translate('xpack.nightshift.knowledge.team.services', {
            defaultMessage: 'Services owned',
          })}
        </h3>
      </EuiTitle>
      <EuiSpacer size="xs" />
      {rows.map(({ owned, service, knowledge, noRunbook, noAlert }) => (
        <EuiFlexGroup
          key={owned.name}
          gutterSize="s"
          alignItems="center"
          responsive={false}
          wrap
          className={css`
            padding: ${euiTheme.size.xs} 0;
            border-bottom: ${euiTheme.border.thin};
          `}
          data-test-subj={`nightshiftKnowledgeTeamService-${owned.name}`}
        >
          <EuiFlexItem
            className={css`
              min-width: 140px;
            `}
          >
            {service ? (
              <EuiLink onClick={() => onOpen(service)}>{owned.name}</EuiLink>
            ) : (
              <EuiText size="s">{owned.name}</EuiText>
            )}
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              {i18n.translate('xpack.nightshift.knowledge.team.knowledgeCount', {
                defaultMessage:
                  '{count, plural, =0 {no knowledge} one {# entry} other {# entries}}',
                values: { count: knowledge },
              })}
            </EuiText>
          </EuiFlexItem>
          {noRunbook ? (
            <EuiFlexItem grow={false}>
              <EuiBadge color="warning">
                {i18n.translate('xpack.nightshift.knowledge.team.noRunbook', {
                  defaultMessage: 'No runbook',
                })}
              </EuiBadge>
            </EuiFlexItem>
          ) : null}
          {noAlert ? (
            <EuiFlexItem grow={false}>
              <EuiBadge color="hollow">
                {i18n.translate('xpack.nightshift.knowledge.team.noAlert', {
                  defaultMessage: 'No alert',
                })}
              </EuiBadge>
            </EuiFlexItem>
          ) : null}
          <EuiFlexItem grow={false}>
            {owned.status === 'confirmed' ? (
              <EuiBadge color="success">
                {i18n.translate('xpack.nightshift.knowledge.team.confirmed', {
                  defaultMessage: 'Confirmed',
                })}
              </EuiBadge>
            ) : (
              <SuggestedBadge team={team.slug} service={owned.name} />
            )}
          </EuiFlexItem>
          {canManage && owned.status === 'suggested' ? (
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                size="xs"
                iconType="check"
                onClick={() => confirmService.mutate({ team: team.slug, service: owned.name })}
              >
                {i18n.translate('xpack.nightshift.knowledge.team.confirm', {
                  defaultMessage: 'Confirm',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
          ) : null}
          {service ? (
            <EuiFlexItem
              grow={false}
              className={css`
                inline-size: 96px;
              `}
            >
              <ConfidenceIndicator node={service} />
            </EuiFlexItem>
          ) : null}
        </EuiFlexGroup>
      ))}
    </div>
  );
};

const EntryContent = ({
  graph,
  node,
  onClose,
  onOpen,
  onAsk,
  onAskMessage,
  onShowInList,
  filters,
  backTo,
  onBack,
  onFilterType,
}: EntryFlyoutProps & { node: KnowledgeNode }) => {
  const { application, http } = useKibana().services;
  const { canManage, canManageAndConfigure } = getNightshiftCapabilities(
    application.capabilities.nightshift
  );
  const username = useCurrentUsername();
  const confirmTitleId = useGeneratedHtmlId();
  const [pending, setPending] = useState<Pending>();
  const [confirmUnavailable, setConfirmUnavailable] = useState(false);

  const wiki = useWikiPage(node.pageId);
  const memory = useMemoryPage(node.memoryId);
  const tree = useDecisionTree(node.treeSymptom);
  const { data: ownership } = useTeams();
  const { confirmService, updateTeam } = useOwnershipActions();
  const archiveWiki = useArchiveWikiPage();
  const restoreWiki = useRestoreWikiPage();
  const confirmWiki = useConfirmWikiPage();
  const withdrawWiki = useWithdrawWikiConfirmation();
  const setMemoryArchived = useSetMemoryArchived();
  const deleteMemory = useDeleteMemoryPage();

  const page = wiki.data?.page;
  const memoryDetail = memory.data;
  const treeDetail = tree.data?.tree;
  const teams = ownership?.teams ?? [];
  const team = node.teamSlug
    ? teams.find((candidate) => candidate.slug === node.teamSlug)
    : undefined;
  const isOwnership = node.kind === 'team' || node.kind === 'service';

  const investigations = unique([
    page?.conversation_id,
    ...(page?.authored_by ?? []),
    memoryDetail?.page.conversation_id,
    node.conversationId,
  ]);
  const investigationTitle = useInvestigationInfo(investigations[0])?.title;

  // Team and service pages say no more than their ownership records, so they are not shown.
  const rawContent = isOwnership
    ? undefined
    : (page?.content ?? memoryDetail?.page.content ?? treeDetail?.markdown);
  const content = rawContent
    ? withoutLeadingTitle(contentWithoutDuplicateTitle(node.label, rawContent))
    : undefined;
  const isLoading =
    (node.pageId !== undefined && !isOwnership && wiki.isLoading) ||
    (node.memoryId !== undefined && memory.isLoading) ||
    (node.treeSymptom !== undefined && tree.isLoading);

  const summary =
    node.kind === 'memory'
      ? firstLine(memoryDetail?.page.context)
      : isOwnership || node.kind === 'decision_tree'
        ? undefined
        : page?.description || undefined;

  const sources = unique([...(page?.sources ?? node.sources ?? [])]);
  const confirmedBy = page?.confirmed_by ?? node.confirmedBy;
  const shownNode: KnowledgeNode = confirmedBy?.length ? { ...node, confirmedBy } : node;

  const details: EntryDetail[] = [];
  if (node.kind === 'memory' && memoryDetail) {
    const tags = memoryDetail.page.tags.filter((tag) => tag !== 'memory');
    const conversationId = memoryDetail.page.conversation_id;
    details.push(
      {
        key: 'usefulness',
        label: i18n.translate('xpack.nightshift.knowledge.entry.usefulness', {
          defaultMessage: 'Usefulness',
        }),
        value: percent(memoryDetail.usefulness),
      },
      {
        key: 'confidence',
        label: i18n.translate('xpack.nightshift.knowledge.entry.memoryConfidence', {
          defaultMessage: 'Confidence',
        }),
        value: percent(memoryDetail.confidence),
      }
    );
    if (tags.length > 0) {
      details.push({
        key: 'tags',
        label: i18n.translate('xpack.nightshift.knowledge.entry.tags', {
          defaultMessage: 'Tags',
        }),
        value: (
          <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
            {tags.map((tag) => (
              <EuiFlexItem grow={false} key={tag}>
                {filters ? (
                  <FilterChip
                    label={tag}
                    tooltip={i18n.translate('xpack.nightshift.knowledge.chip.filterTag', {
                      defaultMessage: 'Filter the wiki by this tag',
                    })}
                    active={filters.isActive('tag', tag)}
                    onToggle={() => filters.toggle('tag', tag)}
                    testSubj={`nightshiftKnowledgeChip-tag-${tag}`}
                  />
                ) : (
                  <EuiBadge color="hollow">{tag}</EuiBadge>
                )}
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        ),
      });
    }
    if (conversationId) {
      details.push({
        key: 'task',
        label: i18n.translate('xpack.nightshift.knowledge.entry.sourceTask', {
          defaultMessage: 'Source task',
        }),
        value: (
          <EuiLink
            href={http.basePath.prepend(
              getSourceTaskPath(conversationId, memoryDetail.page.agent_id)
            )}
          >
            {i18n.translate('xpack.nightshift.knowledge.entry.openTask', {
              defaultMessage: 'Open the conversation',
            })}
          </EuiLink>
        ),
      });
    }
  }
  if (node.kind === 'decision_tree' && treeDetail) {
    details.push(
      {
        key: 'symptom',
        label: i18n.translate('xpack.nightshift.knowledge.entry.symptom', {
          defaultMessage: 'Symptom',
        }),
        value: treeDetail.symptom,
      },
      {
        key: 'steps',
        label: i18n.translate('xpack.nightshift.knowledge.entry.steps', {
          defaultMessage: 'Steps',
        }),
        value: treeDetail.node_count,
      },
      {
        key: 'learnings',
        label: i18n.translate('xpack.nightshift.knowledge.entry.learnings', {
          defaultMessage: 'Learnings',
        }),
        value: treeDetail.learning_count,
      },
      {
        key: 'version',
        label: i18n.translate('xpack.nightshift.knowledge.entry.version', {
          defaultMessage: 'Version',
        }),
        value: treeDetail.version,
      }
    );
  }
  if (page && !isOwnership) {
    details.push(
      {
        key: 'status',
        label: i18n.translate('xpack.nightshift.knowledge.entry.status', {
          defaultMessage: 'Status',
        }),
        value: getWikiStatusLabel(page.status),
      },
      {
        key: 'corroborations',
        label: i18n.translate('xpack.nightshift.knowledge.entry.corroborations', {
          defaultMessage: 'Corroborations',
        }),
        value: page.corroborations,
      }
    );
    if (confirmedBy && confirmedBy.length > 0) {
      details.push({
        key: 'confirmedBy',
        label: i18n.translate('xpack.nightshift.knowledge.entry.confirmedByDetail', {
          defaultMessage: 'Confirmed by',
        }),
        value: confirmedBy.map((entry) => entry.user).join(', '),
      });
    }
    if ((page.authored_by ?? []).length > 0) {
      details.push({
        key: 'authors',
        label: i18n.translate('xpack.nightshift.knowledge.entry.authors', {
          defaultMessage: 'Written in',
        }),
        value: i18n.translate('xpack.nightshift.knowledge.entry.authorsCount', {
          defaultMessage: '{count, plural, one {# investigation} other {# investigations}}',
          values: { count: page.authored_by?.length ?? 0 },
        }),
      });
    }
  }

  const kindBody =
    node.kind === 'service' ? (
      <>
        <ServiceOwnerPanel service={node.service ?? node.label} canManage={canManage} />
        <EuiSpacer size="m" />
        <ServiceInvestigations service={node.service ?? node.label} />
      </>
    ) : node.kind === 'team' && team ? (
      <TeamBody graph={graph} team={team} canManage={canManage} onOpen={onOpen} />
    ) : undefined;

  const actions: EntryAction[] = [];
  if (canManage && page?.version !== undefined && !isOwnership) {
    actions.push(
      page.status === 'archived'
        ? {
            key: 'restore',
            label: i18n.translate('xpack.nightshift.knowledge.entry.restore', {
              defaultMessage: 'Restore',
            }),
            icon: 'refresh',
            onClick: () => setPending({ kind: 'restore' }),
          }
        : {
            key: 'archive',
            label: i18n.translate('xpack.nightshift.knowledge.entry.archive', {
              defaultMessage: 'Archive',
            }),
            icon: 'archive',
            onClick: () => setPending({ kind: 'archive' }),
          }
    );
  }
  if (canManage && memoryDetail) {
    actions.push(
      memoryDetail.page.archived
        ? {
            key: 'restore',
            label: i18n.translate('xpack.nightshift.knowledge.entry.restore', {
              defaultMessage: 'Restore',
            }),
            icon: 'refresh',
            onClick: () => setPending({ kind: 'restore' }),
          }
        : {
            key: 'archive',
            label: i18n.translate('xpack.nightshift.knowledge.entry.archive', {
              defaultMessage: 'Archive',
            }),
            icon: 'archive',
            onClick: () => setPending({ kind: 'archive' }),
          }
    );
    if (canManageAndConfigure) {
      actions.push({
        key: 'delete',
        label: i18n.translate('xpack.nightshift.knowledge.entry.delete', {
          defaultMessage: 'Delete',
        }),
        icon: 'trash',
        color: 'danger',
        onClick: () => setPending({ kind: 'delete' }),
      });
    }
  }

  // "This is correct": a person's confirmation on wiki pages; the ownership confirm for teams and
  // services; nothing for memories and decision trees, which have no confirm.
  const hasConfirmedMyself =
    username !== undefined && (confirmedBy ?? []).some((entry) => entry.user === username);
  const suggestedOwner =
    node.kind === 'service'
      ? teams
          .flatMap((candidate) =>
            candidate.services
              .filter(
                (owned) =>
                  owned.status === 'suggested' &&
                  nameKey(owned.name) === nameKey(node.service ?? node.label)
              )
              .map((owned) => ({ team: candidate.slug, service: owned.name }))
          )
          .at(0)
      : undefined;
  let onConfirm: (() => void) | undefined;
  let onWithdraw: (() => void) | undefined;
  if (node.kind === 'team') {
    onConfirm =
      canManage && team && team.status === 'suggested'
        ? () => updateTeam.mutate({ slug: team.slug, body: { status: 'confirmed' } })
        : undefined;
  } else if (node.kind === 'service') {
    onConfirm =
      canManage && suggestedOwner ? () => confirmService.mutate(suggestedOwner) : undefined;
  } else if (page && !confirmUnavailable) {
    const onError = (error: unknown) => {
      if (isNotFound(error)) {
        setConfirmUnavailable(true);
      }
    };
    if (hasConfirmedMyself) {
      onWithdraw = () => withdrawWiki.mutate({ id: page.id }, { onError });
    } else {
      onConfirm = () => confirmWiki.mutate({ id: page.id }, { onError });
    }
  }
  const onReport = onAskMessage
    ? (note: string) =>
        onAskMessage(
          i18n.translate('xpack.nightshift.knowledge.entry.reportMessage', {
            defaultMessage:
              'Something is wrong in the Nightshift wiki {kind} "{title}": {note}\n\nCheck it against the evidence and correct the entry.',
            values: {
              kind: getKindSingularLabel(node.kind).toLowerCase(),
              title: node.label,
              note,
            },
          })
        )
    : undefined;

  const confirm = () => {
    const done = { onSettled: () => setPending(undefined) };
    if (!pending) {
      return;
    }
    if (page?.version !== undefined) {
      if (pending.kind === 'archive') {
        archiveWiki.mutate({ id: page.id, version: page.version }, done);
      } else if (pending.kind === 'restore') {
        restoreWiki.mutate(
          {
            entity_type: page.entity_type,
            slug: page.slug,
            title: page.title,
            ...(page.description !== undefined ? { description: page.description } : {}),
            content: page.content,
            status: 'tentative',
            version: page.version,
          },
          done
        );
      }
      return;
    }
    if (memoryDetail) {
      if (pending.kind === 'delete') {
        deleteMemory.mutate(
          { id: memoryDetail.page.id, version: memoryDetail.version },
          { onSuccess: onClose, onSettled: () => setPending(undefined) }
        );
      } else {
        setMemoryArchived.mutate(
          { id: memoryDetail.page.id, archived: pending.kind === 'archive' },
          done
        );
      }
    }
  };

  const confirmCopy = {
    archive: {
      title: i18n.translate('xpack.nightshift.knowledge.entry.archiveTitle', {
        defaultMessage: 'Archive "{title}"?',
        values: { title: node.label },
      }),
      body: i18n.translate('xpack.nightshift.knowledge.entry.archiveBody', {
        defaultMessage: 'Investigations stop using it. You can restore it later.',
      }),
      button: i18n.translate('xpack.nightshift.knowledge.entry.archive', {
        defaultMessage: 'Archive',
      }),
    },
    restore: {
      title: i18n.translate('xpack.nightshift.knowledge.entry.restoreTitle', {
        defaultMessage: 'Restore "{title}"?',
        values: { title: node.label },
      }),
      body: i18n.translate('xpack.nightshift.knowledge.entry.restoreBody', {
        defaultMessage: 'It comes back as not confirmed, for later runs to corroborate.',
      }),
      button: i18n.translate('xpack.nightshift.knowledge.entry.restore', {
        defaultMessage: 'Restore',
      }),
    },
    delete: {
      title: i18n.translate('xpack.nightshift.knowledge.entry.deleteTitle', {
        defaultMessage: 'Delete "{title}"?',
        values: { title: node.label },
      }),
      body: i18n.translate('xpack.nightshift.knowledge.entry.deleteBody', {
        defaultMessage: 'This cannot be undone.',
      }),
      button: i18n.translate('xpack.nightshift.knowledge.entry.delete', {
        defaultMessage: 'Delete',
      }),
    },
  };

  return (
    <>
      <EntryLayout
        graph={graph}
        node={shownNode}
        onOpen={onOpen}
        onAsk={onAsk}
        onShowInList={onShowInList}
        filters={filters}
        backTo={backTo}
        onBack={onBack}
        onFilterType={onFilterType}
        onAskGap={onAskMessage}
        summary={summary}
        content={content}
        isLoading={isLoading}
        investigations={investigations}
        investigationTitle={investigationTitle}
        sources={sources}
        kindBody={kindBody}
        details={details}
        actions={actions}
        onConfirm={onConfirm}
        onWithdraw={onWithdraw}
        isConfirming={confirmWiki.isLoading || withdrawWiki.isLoading}
        onReport={onReport}
      />
      {pending ? (
        <EuiConfirmModal
          aria-labelledby={confirmTitleId}
          titleProps={{ id: confirmTitleId }}
          title={confirmCopy[pending.kind].title}
          onCancel={() => setPending(undefined)}
          onConfirm={confirm}
          cancelButtonText={i18n.translate('xpack.nightshift.knowledge.entry.cancel', {
            defaultMessage: 'Cancel',
          })}
          confirmButtonText={confirmCopy[pending.kind].button}
          buttonColor={pending.kind === 'restore' ? 'primary' : 'danger'}
          data-test-subj="nightshiftKnowledgeEntryConfirm"
        >
          <p>{confirmCopy[pending.kind].body}</p>
        </EuiConfirmModal>
      ) : null}
    </>
  );
};
