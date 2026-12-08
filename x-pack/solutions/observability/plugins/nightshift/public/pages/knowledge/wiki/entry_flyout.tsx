/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBadge,
  EuiConfirmModal,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiLink,
  EuiSpacer,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import { useKibana } from '../../../hooks/use_kibana';
import { useOwnershipActions, useTeams } from '../../../data/ownership/use_ownership';
import { useCurrentUsername } from '../../../data/automations/use_automations';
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
  type KnowledgeGraph,
  type KnowledgeNode,
  type KnowledgeNodeKind,
} from './knowledge_graph';
import { getKindSingularLabel } from './kind_labels';
import { useInvestigationInfo } from './use_investigation_infos';
import { FilterChip, type FilterActions } from './filter_chips';
import { RecordHeader } from './record_header';
import { TelemetryLine } from './telemetry_line';
import type { EntryFilterActions } from './entry_filter';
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
  /** Opens the map around this entry. */
  onShowRelationships?: (node: KnowledgeNode) => void;
  /** One-click "filter by this entry". */
  entryFilter?: EntryFilterActions;
  /** Filters the wiki behind the flyout by a clicked value. */
  filters?: FilterActions;
  /** The entry this one was opened from, for the Back link. */
  backTo?: KnowledgeNode;
  onBack?: () => void;
  onFilterType?: (kind: KnowledgeNodeKind) => void;
  /**
   * Opened beside a team's or service's flyout, as the child in its EUI flyout session. A child
   * takes a named size and overlays; the wiki's own reader is a pushed, measured flyout.
   */
  asChild?: boolean;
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

export const EntryFlyout = ({ node, onClose, asChild = false, ...rest }: EntryFlyoutProps) => {
  const widths = flyoutWidths(useWindowWidth());
  return (
    <EuiFlyout
      {...(asChild
        ? { type: 'overlay' as const, size: 's' as const }
        : {
            type: 'push' as const,
            size: widths.size,
            maxWidth: widths.maxWidth,
            minWidth: widths.minWidth,
            pushMinBreakpoint: 'l' as const,
          })}
      resizable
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

const EntryContent = ({
  graph,
  node,
  onClose,
  onOpen,
  onAsk,
  onAskMessage,
  onShowInList,
  onShowRelationships,
  entryFilter,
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
  const evidence = page?.evidence ?? node.evidence ?? [];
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

  // Team and service entries start with where their record stands; the services a team owns are on
  // its own page, so the per-service rows (and their Confirm buttons) are not repeated here.
  const kindBody =
    node.kind === 'service' ? (
      <>
        <RecordHeader graph={graph} node={node} canManage={canManage} />
        <TelemetryLine service={node.service ?? node.label} />
        <EuiSpacer size="m" />
        <ServiceOwnerPanel service={node.service ?? node.label} canManage={canManage} />
        <EuiSpacer size="m" />
        <ServiceInvestigations service={node.service ?? node.label} />
      </>
    ) : node.kind === 'team' ? (
      <RecordHeader graph={graph} node={node} canManage={canManage} />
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
        onShowRelationships={onShowRelationships}
        entryFilter={entryFilter}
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
        evidence={evidence}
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
