/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo, useState } from 'react';
import {
  EuiButtonIcon,
  EuiCopy,
  EuiFlexGrid,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { Entity } from '../../../../../common/api/entity_analytics';
import { AssetCriticalityBadge } from '../../../../entity_analytics/components/asset_criticality/asset_criticality_badge';
import { AssetCriticalityModal } from '../../../../entity_analytics/components/asset_criticality/asset_criticality_selector';
import type { CriticalityLevelWithUnassigned } from '../../../../../common/entity_analytics/asset_criticality/types';
import { useGetWatchlists } from '../../../../entity_analytics/api/hooks/use_get_watchlists';
import { getWatchlistName } from '../../../../../common/entity_analytics/watchlists/constants';
import { EntitySourceValue, TruncatedBadgeList } from './entity_source_value';
import {
  getMaxCriticality,
  getUnionEntitySources,
  getUnionWatchlistIds,
  isEntityGroupView,
} from '../utils/entity_store_group_utils';

const WATCHLISTS_OVERFLOW_TOOLTIP_TITLE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.grid.watchlistsOverflowTitle',
  { defaultMessage: 'Additional watchlists' }
);

const ENTITY_IDS_OVERFLOW_TOOLTIP_TITLE = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.grid.entityIdsOverflowTitle',
  { defaultMessage: 'Additional entity IDs' }
);

/**
 * Same collapse as `@kbn/flyout-info-blocks`: a cell never goes below 140px.
 * Four blocks step 4 → 3 → 2 → 1 as the row narrows.
 */
const INFO_BLOCK_MIN_WIDTH = 140;
const DIVIDED_COLUMNS = 4;
const INFO_BLOCK_CONTAINER = 'entitySummaryRow';

const dividedColumnState = (columns: number) => `
  grid-template-columns: repeat(${columns}, minmax(0, 1fr));

  & > :nth-child(n)::before {
    display: block;
  }
  & > :nth-child(${columns}n)::before {
    display: none;
  }

  & > :nth-child(n)::after {
    display: none;
  }
  & > :nth-child(${columns}n + 1)::after {
    display: block;
  }
  & > :nth-child(1)::after {
    display: none;
  }
`;

const dividedResponsiveGrid = () => {
  let steps = '';
  for (let columns = DIVIDED_COLUMNS - 1; columns >= 1; columns--) {
    steps += `
      @container ${INFO_BLOCK_CONTAINER} (width < ${(columns + 1) * INFO_BLOCK_MIN_WIDTH}px) {
        ${dividedColumnState(columns)}
      }
    `;
  }
  return `${dividedColumnState(DIVIDED_COLUMNS)}${steps}`;
};

interface EntitySummaryGridProps {
  /** Primary record: its id is the one shown (and copied) in the Entity ID panel. */
  entityRecord: Entity;
  /**
   * Other records that resolve to `entityRecord` (its aliases). When non-empty, the Entity ID panel
   * lists the alias ids behind a `+N` badge, asset criticality shows the most severe level across
   * the group, and data sources and watchlists are the union across the group; criticality is
   * read-only in that mode because a single edit can't target all members.
   */
  aliasRecords?: readonly Entity[];
  criticalityLevel?: CriticalityLevelWithUnassigned | null;
  onCriticalitySave?: (value: CriticalityLevelWithUnassigned) => void;
  /**
   * `grid` renders four bordered cards. `divided` renders one bordered card whose cells wrap
   * like `@kbn/flyout-info-blocks` (140px minimum), with subdued labels and emphasized values.
   */
  layout?: 'grid' | 'divided';
}

export const EntitySummaryGrid = memo(
  ({
    entityRecord,
    aliasRecords,
    criticalityLevel,
    onCriticalitySave,
    layout = 'grid',
  }: EntitySummaryGridProps) => {
    const { euiTheme } = useEuiTheme();
    const [modalVisible, setModalVisible] = useState(false);
    const isDivided = layout === 'divided';

    const entityId = entityRecord.entity?.id;
    const isGroupView = isEntityGroupView(aliasRecords);

    const groupRecords = isGroupView ? [entityRecord, ...aliasRecords] : [entityRecord];
    const aliasEntityIds = isGroupView ? getAliasEntityIds(aliasRecords, entityId) : [];
    const dataSources = getUnionEntitySources(groupRecords);
    const watchlistIds = getUnionWatchlistIds(groupRecords);
    const displayedCriticality = isGroupView ? getMaxCriticality(groupRecords) : criticalityLevel;

    const criticalitySaveHandler = isGroupView ? undefined : onCriticalitySave;

    const fields = (
      <>
        <SummaryCell
          layout={layout}
          label={
            isDivided
              ? i18n.translate('xpack.securitySolution.flyout.entityDetails.grid.resourceLabel', {
                  defaultMessage: 'Resource',
                })
              : i18n.translate('xpack.securitySolution.flyout.entityDetails.grid.entityIdLabel', {
                  defaultMessage: 'Entity ID',
                })
          }
        >
          <TruncatedBadgeList
            values={entityId ? [entityId, ...aliasEntityIds] : []}
            overflowTooltipTitle={ENTITY_IDS_OVERFLOW_TOOLTIP_TITLE}
            showValueTooltip
            emphasizeValue={isDivided}
            trailing={entityId ? <CopyEntityIdButton entityId={entityId} /> : undefined}
            data-test-subj="entityIdCell"
            textSize={isDivided ? 's' : 'xs'}
          />
        </SummaryCell>
        <SummaryCell
          layout={layout}
          label={i18n.translate(
            'xpack.securitySolution.flyout.entityDetails.grid.dataSourceLabel',
            {
              defaultMessage: 'Data source',
            }
          )}
        >
          <EntitySourceValue
            values={dataSources}
            textSize={isDivided ? 's' : 'xs'}
            emphasizeValue={isDivided}
          />
        </SummaryCell>
        <SummaryCell
          layout={layout}
          label={i18n.translate(
            'xpack.securitySolution.flyout.entityDetails.grid.assetCriticalityLabel',
            { defaultMessage: 'Asset criticality' }
          )}
        >
          <AssetCriticalityCell
            criticalityLevel={displayedCriticality}
            canEdit={!!criticalitySaveHandler}
            emphasizeValue={isDivided}
            onOpenModal={() => setModalVisible(true)}
          />
        </SummaryCell>
        <SummaryCell
          layout={layout}
          label={i18n.translate(
            'xpack.securitySolution.flyout.entityDetails.grid.watchlistsLabel',
            {
              defaultMessage: 'Watchlists',
            }
          )}
        >
          <WatchlistsCell watchlistIds={watchlistIds} emphasizeValue={isDivided} />
        </SummaryCell>
      </>
    );

    return (
      <>
        {isDivided ? (
          <div
            css={css`
              container-type: inline-size;
              container-name: ${INFO_BLOCK_CONTAINER};
            `}
          >
            <EuiPanel hasBorder paddingSize="none" data-test-subj="entitySummaryRow">
              <div
                css={css`
                  display: grid;
                  margin: 0;
                  ${dividedResponsiveGrid()}

                  & > * {
                    position: relative;
                    min-width: 0;
                  }

                  /* Column divider on each cell's inline-end edge. 16px inset keeps a 36px rule. */
                  & > *::before {
                    content: '';
                    position: absolute;
                    inset-inline-end: 0;
                    inset-block: ${euiTheme.size.base};
                    inline-size: ${euiTheme.border.width.thin};
                    background-color: ${euiTheme.border.color};
                    display: block;
                  }

                  /* Row separator, drawn by the first cell of each wrapped row. */
                  & > *::after {
                    content: '';
                    position: absolute;
                    inset-block-start: 0;
                    inset-inline-start: ${euiTheme.size.base};
                    inline-size: calc(100cqw - ${euiTheme.size.base} * 2 - 2px);
                    block-size: ${euiTheme.border.width.thin};
                    background-color: ${euiTheme.border.color};
                    display: none;
                  }
                `}
              >
                {fields}
              </div>
            </EuiPanel>
          </div>
        ) : (
          <>
            <EuiSpacer size="s" />
            <EuiFlexGrid columns={2} gutterSize="s">
              {fields}
            </EuiFlexGrid>
            <EuiSpacer size="s" />
          </>
        )}
        {modalVisible && criticalitySaveHandler && (
          <AssetCriticalityModal
            initialCriticalityLevel={
              displayedCriticality === 'unassigned' ? undefined : displayedCriticality
            }
            onSave={(value) => {
              criticalitySaveHandler(value);
              setModalVisible(false);
            }}
            toggle={setModalVisible}
          />
        )}
      </>
    );
  }
);
EntitySummaryGrid.displayName = 'EntitySummaryGrid';

/** Distinct `entity.id`s of the aliases, in the order they were loaded, never repeating the target's. */
const getAliasEntityIds = (
  aliasRecords: readonly Entity[],
  targetEntityId: string | undefined
): string[] =>
  Array.from(
    new Set(
      aliasRecords
        .map((record) => record.entity?.id)
        .filter((id): id is string => !!id && id !== targetEntityId)
    )
  );

const COPY_TO_CLIPBOARD = i18n.translate(
  'xpack.securitySolution.flyout.entityDetails.grid.copyToClipboard',
  { defaultMessage: 'Copy to clipboard' }
);

const CopyEntityIdButton = memo(({ entityId }: { entityId: string }) => (
  // Height 0 with visible overflow keeps the button from pushing the text down; the button is
  // translated up by half its height to center it vertically.
  <div
    css={css`
      height: 0;
      overflow: visible;
      align-self: center;
    `}
  >
    <EuiCopy textToCopy={entityId}>
      {(copy) => (
        <EuiToolTip content={COPY_TO_CLIPBOARD} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="copy"
            aria-label={COPY_TO_CLIPBOARD}
            onClick={copy}
            iconSize="s"
            color="text"
            css={css`
              transform: translateY(-50%);
            `}
          />
        </EuiToolTip>
      )}
    </EuiCopy>
  </div>
));
CopyEntityIdButton.displayName = 'CopyEntityIdButton';

const SummaryCell = memo(
  ({
    layout,
    label,
    children,
  }: {
    layout: 'grid' | 'divided';
    label: string;
    children: React.ReactNode;
  }) => {
    const { euiTheme } = useEuiTheme();
    const labelNode =
      layout === 'divided' ? (
        <EuiText size="xs" color="subdued">
          {label}
        </EuiText>
      ) : (
        <EuiText size="xs">
          <strong>{label}</strong>
        </EuiText>
      );
    // 44px label + value stack. Cell padding is 12px (size.m).
    const blockHeight = `calc(${euiTheme.size.xxl} + ${euiTheme.size.xs})`;
    const body =
      layout === 'divided' ? (
        <div
          css={css`
            display: flex;
            flex-direction: column;
            justify-content: flex-start;
            height: ${blockHeight};
            min-width: 0;
            /* EuiFlexGroup grows. Two classes so this wins and every value stays on the label's next line. */
            && > * {
              flex-grow: 0;
            }
          `}
        >
          {labelNode}
          {children}
        </div>
      ) : (
        <>
          {labelNode}
          <EuiSpacer size="xs" />
          {children}
        </>
      );

    if (layout === 'divided') {
      return (
        <div
          css={css`
            min-width: 0;
            padding: ${euiTheme.size.m};
          `}
        >
          {body}
        </div>
      );
    }

    return (
      <EuiPanel
        hasBorder
        paddingSize="s"
        css={css`
          min-width: 0;
          padding: 8px 12px 10px;
        `}
      >
        {body}
      </EuiPanel>
    );
  }
);
SummaryCell.displayName = 'SummaryCell';

const AssetCriticalityCell = memo(
  ({
    criticalityLevel,
    canEdit,
    emphasizeValue = false,
    onOpenModal,
  }: {
    criticalityLevel?: CriticalityLevelWithUnassigned | null;
    canEdit: boolean;
    emphasizeValue?: boolean;
    onOpenModal: () => void;
  }) => {
    const { euiTheme } = useEuiTheme();
    return (
      <EuiFlexGroup
        gutterSize="xs"
        alignItems="center"
        responsive={false}
        data-test-subj="asset-criticality-cell"
        css={
          canEdit
            ? css`
                cursor: pointer;
              `
            : undefined
        }
        onClick={canEdit ? onOpenModal : undefined}
      >
        <EuiFlexItem grow={false}>
          <AssetCriticalityBadge
            criticalityLevel={criticalityLevel ?? 'unassigned'}
            textSize={emphasizeValue ? 's' : 'xs'}
            style={emphasizeValue ? { fontWeight: euiTheme.font.weight.bold } : undefined}
          />
        </EuiFlexItem>
        {canEdit && (
          <EuiFlexItem grow={false}>
            <EuiIcon
              type="chevronSingleDown"
              size="s"
              aria-hidden={true}
              data-test-subj="asset-criticality-edit-chevron"
            />
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    );
  }
);
AssetCriticalityCell.displayName = 'AssetCriticalityCell';

const WatchlistsCell = memo(
  ({
    watchlistIds,
    emphasizeValue = false,
  }: {
    watchlistIds: string[];
    emphasizeValue?: boolean;
  }) => {
    const { data: watchlistsData } = useGetWatchlists();

    const watchlistNamesById = useMemo(() => {
      const map = new Map<string, string>();
      (watchlistsData ?? []).forEach((watchlist: { id?: string; name: string }) => {
        if (watchlist.id) {
          map.set(watchlist.id, watchlist.name);
        }
      });
      return map;
    }, [watchlistsData]);

    const resolvedNames = useMemo<string[]>(() => {
      if (watchlistIds.length === 0) return [];
      return watchlistIds
        .map((id) => {
          const watchlistName = watchlistNamesById.get(id) ?? getWatchlistName(id);
          // If all we have is the ID, the watchlist has likely been deleted
          return watchlistName !== id ? watchlistName : undefined;
        })
        .filter((name): name is string => name !== undefined);
    }, [watchlistIds, watchlistNamesById]);

    return (
      <TruncatedBadgeList
        values={resolvedNames}
        overflowTooltipTitle={WATCHLISTS_OVERFLOW_TOOLTIP_TITLE}
        data-test-subj="entityWatchlistsCell"
        textSize={emphasizeValue ? 's' : 'xs'}
        emphasizeValue={emphasizeValue}
      />
    );
  }
);
WatchlistsCell.displayName = 'WatchlistsCell';
