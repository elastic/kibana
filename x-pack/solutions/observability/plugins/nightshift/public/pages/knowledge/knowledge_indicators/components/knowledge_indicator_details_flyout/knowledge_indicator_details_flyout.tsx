/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiBadge,
  EuiButtonIcon,
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiHealth,
  EuiPagination,
  EuiPopover,
  EuiSpacer,
  EuiTitle,
  EuiToolTip,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { DISCOVER_APP_LOCATOR } from '@kbn/deeplinks-analytics';
import type { DiscoverAppLocatorParams } from '@kbn/discover-plugin/common';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { getNightshiftCapabilities } from '@kbn/nightshift-shared';
import type { KnowledgeIndicator } from '@kbn/nightshift-ai';
import type { NightshiftSource } from '@kbn/nightshift-shared';
import { isComputedFeature } from '@kbn/significant-events-schema';
import type { AggregatedFeature } from '@kbn/significant-events-schema';
import React, { useCallback, useMemo, useState } from 'react';
import {
  NIGHTSHIFT_EBT_ACTIONS,
  NIGHTSHIFT_EBT_ELEMENTS,
} from '../../../../../common/ebt_constants';
import { useIsMobile } from '../../../../../hooks/use_is_mobile';
import { useKibana } from '../../../../../hooks/use_kibana';
import { useTimefilter } from '../../../../../hooks/use_timefilter';
import { buildFeatureDiscoverParams } from '../../../../../common/discover_helpers';
import { getKnowledgeIndicatorTitle } from '../../utils/get_knowledge_indicator_title';
import { getConfidenceColor } from '../../../../../common/get_confidence_color';
import { FlyoutMetadataCard } from '../../../../../components/ui/flyout_metadata_card';
import { FlyoutToolbarHeader } from '../../../../../components/ui/flyout_toolbar_header';
import { SeverityBadge } from '../../../../../components/ui/severity_badge';
import { DurabilityBadge } from '../durability_badge';
import { getKnowledgeIndicatorExpiresAt } from '../../utils/get_knowledge_indicator_expires_at';
import { useKnowledgeIndicatorsBulkDelete } from '../../../../../data/knowledge_indicators/use_knowledge_indicators_bulk_delete';
import { useSourcesById } from '../../../../../data/sources/use_sources_by_id';
import { useRulesDemote } from '../../../../../data/rules/use_rules_demote';
import {
  useKnowledgeIndicatorActions,
  DELETE_LABEL,
  EXCLUDE_LABEL,
  RESTORE_LABEL,
} from '../../hooks/use_knowledge_indicator_actions';
import { useQueryLinkCopy } from '../../query_link_copy';
import { durabilityMenuItem } from '../durability_menu_item';
import { useBlocksNewActivity } from '../../../../../data/maintenance/use_significant_events_maintenance';
import { DeleteTableItemsModal } from '../delete_table_items_modal';
import { KnowledgeIndicatorSourceBadge } from '../knowledge_indicator_source_badge';
import { getKnowledgeIndicatorSourceId } from '../../utils/get_knowledge_indicator_source_id';
import { withViewedInstance } from '../../utils/with_viewed_instance';
import { getFeatureTypeLabel } from '../../utils/get_feature_type_label';
import { KnowledgeIndicatorFeatureDetailsContent } from './knowledge_indicator_feature_details_content';
import { KnowledgeIndicatorQueryDetailsContent } from './knowledge_indicator_query_details_content';

interface Props {
  knowledgeIndicator: KnowledgeIndicator;
  occurrencesByQueryId: Record<string, Array<{ x: number; y: number }>>;
  onClose: () => void;
  features: AggregatedFeature[];
  /** Source of the knowledge indicator; absent while the source list loads or if it was deleted. */
  source?: NightshiftSource;
  pageIndex?: number;
  pageCount?: number;
  onSelectPage?: (pageIndex: number) => void;
}

export function KnowledgeIndicatorDetailsFlyout({
  knowledgeIndicator,
  occurrencesByQueryId,
  onClose,
  features,
  source,
  pageIndex,
  pageCount,
  onSelectPage,
}: Props) {
  const {
    services: {
      application: {
        capabilities: { nightshift },
      },
      share,
    },
  } = useKibana();
  const canManage = getNightshiftCapabilities(nightshift).canManage;
  const isMobile = useIsMobile();
  const { timeState } = useTimefilter();
  const flyoutTitleId = useGeneratedHtmlId({ prefix: 'knowledgeIndicatorDetailsFlyoutTitle' });
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [isActionsMenuOpen, setIsActionsMenuOpen] = useState(false);

  const sourceId = getKnowledgeIndicatorSourceId(knowledgeIndicator);
  const { sourcesById, getSourceTitle } = useSourcesById();

  // Header and body show the viewed copy; actions keep targeting the whole row. A uuid left over
  // from a previous indicator matches nothing and falls back to the representative.
  const [viewedInstanceUuid, setViewedInstanceUuid] = useState<string | undefined>();
  const viewedKnowledgeIndicator = useMemo(
    () => withViewedInstance(knowledgeIndicator, viewedInstanceUuid),
    [knowledgeIndicator, viewedInstanceUuid]
  );
  const viewedSourceId = getKnowledgeIndicatorSourceId(viewedKnowledgeIndicator);
  const viewedSource = viewedSourceId === sourceId ? source : sourcesById.get(viewedSourceId);

  const featureFilter =
    viewedKnowledgeIndicator.kind === 'feature'
      ? viewedKnowledgeIndicator.feature.filter
      : undefined;
  const discoverLocator = share.url.locators.get<DiscoverAppLocatorParams>(DISCOVER_APP_LOCATOR);
  const openFeatureInDiscover = useMemo(() => {
    if (!featureFilter || !discoverLocator || !viewedSource) {
      return undefined;
    }
    return () =>
      discoverLocator.navigate(buildFeatureDiscoverParams(viewedSource, featureFilter, timeState));
  }, [discoverLocator, featureFilter, viewedSource, timeState]);

  const streamFeatures = useMemo(
    () => features.filter((f) => f.sources.includes(sourceId)),
    [features, sourceId]
  );

  const {
    excludeFeature,
    restoreFeature,
    promoteQuery,
    setDurability,
    isMutating: isActionMutating,
  } = useKnowledgeIndicatorActions({ onSuccess: onClose });
  const { blocksActivity, activityBlockTooltip } = useBlocksNewActivity();
  const copy = useQueryLinkCopy();

  const { deleteKnowledgeIndicatorsInBulk, isDeleting: isKIDeleting } =
    useKnowledgeIndicatorsBulkDelete({ onSuccess: onClose });

  const { demoteRules, isPending: isDemoting } = useRulesDemote({
    onSuccess: onClose,
    toastTitles: copy.unlink,
  });

  const isDeleting = isKIDeleting || isDemoting;
  const isMutating = isActionMutating || isDeleting;

  const ruleQueryId =
    knowledgeIndicator.kind === 'query' && knowledgeIndicator.rule.backed
      ? knowledgeIndicator.query.id
      : undefined;
  const isRule = ruleQueryId !== undefined;

  const handleDeleteConfirm = useCallback(async () => {
    setShowDeleteModal(false);
    if (ruleQueryId !== undefined) {
      await demoteRules([ruleQueryId]);
    } else {
      await deleteKnowledgeIndicatorsInBulk([knowledgeIndicator]);
    }
  }, [knowledgeIndicator, ruleQueryId, demoteRules, deleteKnowledgeIndicatorsInBulk]);

  const openInDiscoverActionItems = useMemo(() => {
    if (!openFeatureInDiscover) {
      return [];
    }

    return [
      <EuiContextMenuItem
        key="open-in-discover"
        {...getEbtProps({
          action: NIGHTSHIFT_EBT_ACTIONS.OPEN_IN_DISCOVER,
          element: NIGHTSHIFT_EBT_ELEMENTS.KNOWLEDGE_INDICATOR_FLYOUT,
        })}
        icon="discoverApp"
        onClick={() => {
          setIsActionsMenuOpen(false);
          openFeatureInDiscover();
        }}
      >
        {OPEN_IN_DISCOVER_LABEL}
      </EuiContextMenuItem>,
    ];
  }, [openFeatureInDiscover]);

  const featureActionItems = useMemo(() => {
    if (!canManage || knowledgeIndicator.kind !== 'feature') {
      return [];
    }

    const items: React.ReactElement[] = [];
    const computed = isComputedFeature(knowledgeIndicator.feature);

    if (!computed) {
      if (knowledgeIndicator.feature.excluded) {
        items.push(
          <EuiContextMenuItem
            key="feature-restore"
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.RESTORE_KNOWLEDGE_INDICATOR,
              element: NIGHTSHIFT_EBT_ELEMENTS.KNOWLEDGE_INDICATOR_FLYOUT,
            })}
            icon="eye"
            disabled={isMutating}
            onClick={() => {
              setIsActionsMenuOpen(false);
              restoreFeature(knowledgeIndicator.feature);
            }}
          >
            {RESTORE_LABEL}
          </EuiContextMenuItem>
        );
      } else {
        items.push(
          <EuiContextMenuItem
            key="feature-exclude"
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.EXCLUDE_KNOWLEDGE_INDICATOR,
              element: NIGHTSHIFT_EBT_ELEMENTS.KNOWLEDGE_INDICATOR_FLYOUT,
            })}
            icon="eyeSlash"
            disabled={isMutating}
            onClick={() => {
              setIsActionsMenuOpen(false);
              excludeFeature(knowledgeIndicator.feature);
            }}
          >
            {EXCLUDE_LABEL}
          </EuiContextMenuItem>
        );
      }

      items.push(
        durabilityMenuItem({
          knowledgeIndicator,
          disabled: isMutating,
          onToggle: (durable) => {
            setIsActionsMenuOpen(false);
            setDurability({ knowledgeIndicator, durable });
          },
        })
      );
    }

    items.push(
      <EuiContextMenuItem
        key="feature-delete"
        {...getEbtProps({
          action: NIGHTSHIFT_EBT_ACTIONS.DELETE_KNOWLEDGE_INDICATOR,
          element: NIGHTSHIFT_EBT_ELEMENTS.KNOWLEDGE_INDICATOR_FLYOUT,
        })}
        icon="trash"
        color="danger"
        disabled={isMutating}
        onClick={() => {
          setIsActionsMenuOpen(false);
          setShowDeleteModal(true);
        }}
      >
        {DELETE_LABEL}
      </EuiContextMenuItem>
    );

    return items;
  }, [canManage, excludeFeature, isMutating, knowledgeIndicator, restoreFeature, setDurability]);

  const queryActionItems = useMemo(() => {
    if (!canManage || knowledgeIndicator.kind !== 'query') {
      return [];
    }

    const isPromoteDisabled = isMutating || blocksActivity;
    return [
      ...(!knowledgeIndicator.rule.backed
        ? [
            <EuiContextMenuItem
              key="query-promote"
              {...getEbtProps({
                action: NIGHTSHIFT_EBT_ACTIONS.PROMOTE_KNOWLEDGE_INDICATOR,
                element: NIGHTSHIFT_EBT_ELEMENTS.KNOWLEDGE_INDICATOR_FLYOUT,
              })}
              icon="plusCircle"
              disabled={isPromoteDisabled}
              toolTipContent={activityBlockTooltip}
              onClick={() => {
                setIsActionsMenuOpen(false);
                promoteQuery(knowledgeIndicator.query.id);
              }}
            >
              {copy.action}
            </EuiContextMenuItem>,
          ]
        : []),
      durabilityMenuItem({
        knowledgeIndicator,
        disabled: isMutating,
        onToggle: (durable) => {
          setIsActionsMenuOpen(false);
          setDurability({ knowledgeIndicator, durable });
        },
      }),
      <EuiContextMenuItem
        key="query-delete"
        {...getEbtProps({
          action: NIGHTSHIFT_EBT_ACTIONS.DELETE_KNOWLEDGE_INDICATOR,
          element: NIGHTSHIFT_EBT_ELEMENTS.KNOWLEDGE_INDICATOR_FLYOUT,
        })}
        {...(knowledgeIndicator.rule.backed && copy.unlink
          ? { icon: 'eyeSlash' }
          : { icon: 'trash', color: 'danger' as const })}
        disabled={isMutating}
        onClick={() => {
          setIsActionsMenuOpen(false);
          setShowDeleteModal(true);
        }}
      >
        {(knowledgeIndicator.rule.backed && copy.unlink?.action) || DELETE_LABEL}
      </EuiContextMenuItem>,
    ];
  }, [
    activityBlockTooltip,
    blocksActivity,
    canManage,
    copy,
    isMutating,
    knowledgeIndicator,
    promoteQuery,
    setDurability,
  ]);

  const actionItems = [...openInDiscoverActionItems, ...featureActionItems, ...queryActionItems];

  const title = getKnowledgeIndicatorTitle(knowledgeIndicator);

  const metadataCardCss = isMobile ? { minWidth: '40%' } : undefined;

  const hasPagination =
    pageCount !== undefined &&
    pageCount > 1 &&
    pageIndex !== undefined &&
    pageIndex >= 0 &&
    onSelectPage !== undefined;

  return (
    <>
      <EuiFlyout
        onClose={onClose}
        aria-labelledby={flyoutTitleId}
        type="push"
        ownFocus={false}
        size={isMobile ? 'fill' : '40%'}
        hideCloseButton
      >
        <FlyoutToolbarHeader
          leftContent={
            hasPagination ? (
              <EuiFlexItem grow={false}>
                <EuiPagination
                  aria-label={PAGINATION_ARIA_LABEL}
                  pageCount={pageCount}
                  activePage={pageIndex}
                  onPageClick={onSelectPage}
                  compressed
                />
              </EuiFlexItem>
            ) : undefined
          }
        >
          {actionItems.length > 0 && (
            <EuiFlexItem grow={false}>
              <EuiPopover
                aria-label={ACTIONS_MENU_POPOVER_ARIA_LABEL}
                button={
                  <EuiToolTip content={ACTIONS_MENU_BUTTON_ARIA_LABEL} disableScreenReaderOutput>
                    <EuiButtonIcon
                      data-test-subj="significantEventsAppKnowledgeIndicatorDetailsFlyoutActionsButton"
                      iconType="ellipsis"
                      aria-label={ACTIONS_MENU_BUTTON_ARIA_LABEL}
                      isLoading={isMutating}
                      isDisabled={isMutating}
                      onClick={() => setIsActionsMenuOpen((open) => !open)}
                    />
                  </EuiToolTip>
                }
                isOpen={isActionsMenuOpen}
                closePopover={() => setIsActionsMenuOpen(false)}
                panelPaddingSize="none"
                anchorPosition="downRight"
              >
                <EuiContextMenuPanel items={actionItems} />
              </EuiPopover>
            </EuiFlexItem>
          )}
          <EuiFlexItem grow={false}>
            <EuiToolTip content={CLOSE_BUTTON_ARIA_LABEL} disableScreenReaderOutput>
              <EuiButtonIcon
                data-test-subj="significantEventsAppKnowledgeIndicatorDetailsFlyoutCloseButton"
                iconType="cross"
                aria-label={CLOSE_BUTTON_ARIA_LABEL}
                onClick={onClose}
              />
            </EuiToolTip>
          </EuiFlexItem>
        </FlyoutToolbarHeader>

        <EuiFlyoutHeader hasBorder>
          <EuiTitle size="s">
            <h2 id={flyoutTitleId}>{title}</h2>
          </EuiTitle>
          <EuiSpacer size="m" />
          <EuiFlexGroup gutterSize="s" responsive={false} wrap>
            {viewedKnowledgeIndicator.kind === 'feature' ? (
              <>
                <EuiFlexItem css={metadataCardCss}>
                  <FlyoutMetadataCard title={CONFIDENCE_LABEL}>
                    <EuiHealth
                      color={getConfidenceColor(viewedKnowledgeIndicator.feature.confidence)}
                    >
                      {viewedKnowledgeIndicator.feature.confidence}
                    </EuiHealth>
                  </FlyoutMetadataCard>
                </EuiFlexItem>
                <EuiFlexItem css={metadataCardCss}>
                  <FlyoutMetadataCard title={TYPE_LABEL}>
                    <EuiBadge color="hollow">
                      {getFeatureTypeLabel(viewedKnowledgeIndicator.feature.type)}
                    </EuiBadge>
                  </FlyoutMetadataCard>
                </EuiFlexItem>
              </>
            ) : (
              <>
                <EuiFlexItem css={metadataCardCss}>
                  <FlyoutMetadataCard title={SEVERITY_LABEL}>
                    <SeverityBadge score={viewedKnowledgeIndicator.query.severity_score} />
                  </FlyoutMetadataCard>
                </EuiFlexItem>
                <EuiFlexItem css={metadataCardCss}>
                  <FlyoutMetadataCard title={TYPE_LABEL}>
                    <EuiBadge color="hollow">{QUERY_TYPE_LABEL}</EuiBadge>
                  </FlyoutMetadataCard>
                </EuiFlexItem>
              </>
            )}
            <EuiFlexItem css={[{ minWidth: 0 }, metadataCardCss]}>
              <FlyoutMetadataCard title={STREAM_LABEL}>
                <KnowledgeIndicatorSourceBadge
                  knowledgeIndicator={viewedKnowledgeIndicator}
                  sourceId={viewedSourceId}
                  getSourceTitle={getSourceTitle}
                  iconType="database"
                />
              </FlyoutMetadataCard>
            </EuiFlexItem>
            <EuiFlexItem css={metadataCardCss}>
              <FlyoutMetadataCard title={DURABILITY_LABEL}>
                <DurabilityBadge
                  expiresAt={getKnowledgeIndicatorExpiresAt(viewedKnowledgeIndicator)}
                />
              </FlyoutMetadataCard>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlyoutHeader>

        <EuiFlyoutBody>
          {viewedKnowledgeIndicator.kind === 'feature' ? (
            <KnowledgeIndicatorFeatureDetailsContent
              feature={viewedKnowledgeIndicator.feature}
              getSourceTitle={getSourceTitle}
              onSelectInstance={setViewedInstanceUuid}
              onOpenInDiscover={openFeatureInDiscover}
            />
          ) : (
            <KnowledgeIndicatorQueryDetailsContent
              query={viewedKnowledgeIndicator.query}
              occurrences={occurrencesByQueryId[viewedKnowledgeIndicator.query.id]}
              streamFeatures={streamFeatures}
            />
          )}
        </EuiFlyoutBody>
      </EuiFlyout>
      {showDeleteModal ? (
        <DeleteTableItemsModal
          title={
            isRule ? (copy.unlink?.modalTitle ?? DELETE_RULE_MODAL_TITLE) : DELETE_KI_MODAL_TITLE
          }
          {...(isRule &&
            copy.unlink && {
              reversibleAction: {
                confirmLabel: copy.unlink.confirm,
                consequence: copy.unlink.consequence,
              },
            })}
          items={[knowledgeIndicator]}
          onCancel={() => setShowDeleteModal(false)}
          onConfirm={handleDeleteConfirm}
          isLoading={isDeleting}
          {...(isRule && { confirmEbtAction: NIGHTSHIFT_EBT_ACTIONS.CONFIRM_DELETE_RULE })}
        />
      ) : null}
    </>
  );
}

const CLOSE_BUTTON_ARIA_LABEL = i18n.translate(
  'xpack.nightshift.knowledge.knowledgeIndicatorDetailsFlyout.closeButtonAriaLabel',
  {
    defaultMessage: 'Close',
  }
);

const PAGINATION_ARIA_LABEL = i18n.translate(
  'xpack.nightshift.knowledge.knowledgeIndicatorDetailsFlyout.paginationAriaLabel',
  {
    defaultMessage: 'Knowledge indicator pagination',
  }
);

const OPEN_IN_DISCOVER_LABEL = i18n.translate(
  'xpack.nightshift.knowledge.knowledgeIndicatorDetailsFlyout.openInDiscoverActionLabel',
  {
    defaultMessage: 'Open in Discover',
  }
);

const CONFIDENCE_LABEL = i18n.translate(
  'xpack.nightshift.knowledge.knowledgeIndicatorDetailsFlyout.confidenceLabel',
  { defaultMessage: 'Confidence' }
);

const TYPE_LABEL = i18n.translate(
  'xpack.nightshift.knowledge.knowledgeIndicatorDetailsFlyout.typeLabel',
  {
    defaultMessage: 'Type',
  }
);

const STREAM_LABEL = i18n.translate(
  'xpack.nightshift.knowledge.sources.knowledgeIndicatorDetailsFlyout.sourceLabel',
  {
    defaultMessage: 'Source',
  }
);

const SEVERITY_LABEL = i18n.translate(
  'xpack.nightshift.knowledge.knowledgeIndicatorDetailsFlyout.severityLabel',
  { defaultMessage: 'Severity' }
);

const DURABILITY_LABEL = i18n.translate(
  'xpack.nightshift.knowledge.knowledgeIndicatorDetailsFlyout.durabilityLabel',
  { defaultMessage: 'Durability' }
);

const QUERY_TYPE_LABEL = i18n.translate(
  'xpack.nightshift.knowledge.knowledgeIndicatorDetailsFlyout.queryTypeLabel',
  { defaultMessage: 'Query' }
);

const ACTIONS_MENU_BUTTON_ARIA_LABEL = i18n.translate(
  'xpack.nightshift.knowledge.knowledgeIndicatorDetailsFlyout.actionsMenuButtonAriaLabel',
  {
    defaultMessage: 'Actions',
  }
);

const ACTIONS_MENU_POPOVER_ARIA_LABEL = i18n.translate(
  'xpack.nightshift.knowledge.knowledgeIndicatorDetailsFlyout.actionsMenuPopoverAriaLabel',
  {
    defaultMessage: 'Actions menu',
  }
);

const DELETE_KI_MODAL_TITLE = i18n.translate(
  'xpack.nightshift.knowledge.knowledgeIndicatorDetailsFlyout.deleteKIModalTitle',
  {
    defaultMessage: 'Are you sure you want to delete this knowledge indicator?',
  }
);

const DELETE_RULE_MODAL_TITLE = i18n.translate(
  'xpack.nightshift.knowledge.knowledgeIndicatorDetailsFlyout.deleteRuleModalTitle',
  {
    defaultMessage: 'Are you sure you want to delete this rule?',
  }
);
