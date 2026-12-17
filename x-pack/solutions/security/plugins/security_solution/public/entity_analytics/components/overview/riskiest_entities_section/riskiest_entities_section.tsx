/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSkeletonLoading,
  EuiSkeletonRectangle,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { EntityType } from '../../../../../common/entity_analytics/types';
import type { TimeRange } from '../../../../../common/entity_analytics/home/constants';
import { useGetWatchlists } from '../../../api/hooks/use_get_watchlists';
import { FLYOUT_ORIGIN } from '../../../../common/lib/telemetry';
import { useOpenEntitiesInGraph } from '../use_open_entities_in_graph';
import { useCanOpenOverviewGraph } from '../use_can_open_overview_graph';
import { getEntityAnalyticsOverviewScopeId } from '../../../common/scope_time_ranges';
import {
  ENTITY_TYPE_FIELD,
  EMPTY_ENTITY_FILTERS,
  RISK_SCORE_NORM_FIELD,
  getNumber,
  getString,
} from '../../home/entities_grid';
import type { ReadAccess, Row } from '../../home/entities_grid';
import { CRITICALITY_FIELD, WATCHLISTS_FIELD } from '../../home/entities_grid/common';
import { useEntityGridData } from '../../home/entities_grid/hooks/use_entity_grid_data';
import type { UseEntityGridDataOptions } from '../../home/entities_grid/hooks/use_entity_grid_context';
import {
  getRowEntity,
  useEntityRowActions,
} from '../../home/entities_grid/hooks/use_entity_row_actions';
import { ALERT_COUNT_FIELD } from '../../home/entities_grid/queries/alerts';
import { buildEntityFiltersExpression } from '../../home/entities_grid/queries/entity_filters';
import { RISK_SCORE_CHANGE_FIELD } from '../../home/entities_grid/queries/risk_score_change';
import { OverviewSection } from '../overview_section';
import { RiskiestEntityRow } from './riskiest_entity_row';
import { StatusMessage } from '../status_message';

const RISKIEST_ENTITIES_TITLE = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskiestEntities.title',
  {
    defaultMessage: 'Top riskiest entities',
  }
);
const ENTITY_SKELETON_LABEL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskiestEntities.entitySkeletonAriaLabel',
  { defaultMessage: 'entity' }
);
const ENTITY_COUNT_SKELETON_LABEL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskiestEntities.entityCountSkeletonAriaLabel',
  { defaultMessage: 'entity count' }
);
const INVESTIGATE_IN_RISK_GRAPH = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskiestEntities.investigateAllInRiskGraph',
  { defaultMessage: 'Investigate in risk graph' }
);

const SHOWN_ENTITIES = 6;
const CRITICAL_AND_HIGH = ['Critical', 'High'] as const;

/** Resolved entities with a critical or high risk, by score. The filter judges a group by its own level. */
const RISK_ENTITY_EXPRESSION = buildEntityFiltersExpression(
  { ...EMPTY_ENTITY_FILTERS, riskLevels: [...CRITICAL_AND_HIGH] },
  'resolved'
);

type RiskiestStatus = 'loading' | 'error' | 'empty' | 'ready';
const getStatus = ({
  rows,
  total,
  isRowsPending,
  hasError,
}: {
  rows: readonly Row[];
  total: number | undefined;
  isRowsPending: boolean;
  hasError: boolean;
}): RiskiestStatus => {
  if (rows.length > 0) return 'ready';
  if (hasError) return 'error';
  if (isRowsPending) return 'loading';
  // Rows still to come when the count says there are some.
  return total != null && total > 0 ? 'loading' : 'empty';
};

const isEntityType = (value: unknown): value is EntityType =>
  Object.values(EntityType).some((type) => type === value);

const toStringArray = (value: unknown): string[] => {
  if (typeof value === 'string') return [value];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
};

interface RiskiestEntitiesSectionProps {
  timeRange: TimeRange;
  readAccess: ReadAccess;
}

export const RiskiestEntitiesSection: React.FC<RiskiestEntitiesSectionProps> = ({
  timeRange,
  readAccess,
}) => {
  const { data: watchlists } = useGetWatchlists();
  const scopeId = getEntityAnalyticsOverviewScopeId(timeRange);
  const { openEntity, investigateEntityInTimeline } = useEntityRowActions({
    scopeId,
    origin: FLYOUT_ORIGIN.ENTITY_ANALYTICS_OVERVIEW,
  });
  const openInGraph = useOpenEntitiesInGraph({
    scopeId,
    origin: FLYOUT_ORIGIN.ENTITY_ANALYTICS_OVERVIEW,
  });
  const canOpenGraph = useCanOpenOverviewGraph();

  const canReadRisk = readAccess.risk === true;
  const canReadAlerts = readAccess.alerts === true;

  const options = useMemo(
    (): UseEntityGridDataOptions => ({
      sortField: RISK_SCORE_NORM_FIELD,
      sortDirection: 'desc',
      pageSize: SHOWN_ENTITIES,
      entityExpression: RISK_ENTITY_EXPRESSION,
      timeRange,
      rowsMode: 'resolved',
      keepFields: [],
      // A source the user can't read is not queried: its value is left out, not shown as 0.
      columnIds: [
        ...(canReadRisk ? [RISK_SCORE_CHANGE_FIELD] : []),
        ...(canReadAlerts ? [ALERT_COUNT_FIELD] : []),
      ],
    }),
    [timeRange, canReadRisk, canReadAlerts]
  );
  const { rows, total, loadState } = useEntityGridData(options, { includeAnomalyJobs: false });

  const watchlistNameById = useMemo(
    () => new Map((watchlists ?? []).flatMap(({ id, name }) => (id ? [[id, name] as const] : []))),
    [watchlists]
  );

  const status = getStatus({
    rows,
    total,
    isRowsPending: loadState.isRowsPending,
    hasError: loadState.hasError,
  });

  const graphEntities = rows.flatMap((row) => getRowEntity(row) ?? []);

  const getSubtitle = () => {
    if (total != null) {
      return (
        <EuiText size="xs" color="subdued">
          <FormattedMessage
            id="xpack.securitySolution.entityAnalytics.overview.riskiestEntities.summary"
            defaultMessage="In total, {formattedCount} {count, plural, one {entity has} other {entities have}} critical or high risk"
            values={{ count: total, formattedCount: <strong>{total}</strong> }}
          />
        </EuiText>
      );
    }
    if (loadState.isCountPending) {
      return (
        <EuiSkeletonRectangle
          width={220}
          height={16}
          borderRadius="m"
          contentAriaLabel={ENTITY_COUNT_SKELETON_LABEL}
        />
      );
    }
    return (
      <StatusMessage>
        <FormattedMessage
          id="xpack.securitySolution.entityAnalytics.overview.riskiestEntities.countUnavailable"
          defaultMessage="Couldn't load the entity count"
        />
      </StatusMessage>
    );
  };

  const getRows = () => {
    if (status === 'loading') {
      return Array.from({ length: SHOWN_ENTITIES }, (_, index) => ({
        id: `loading-${index}`,
        content: (
          <EuiSkeletonLoading
            isLoading
            contentAriaLabel={ENTITY_SKELETON_LABEL}
            loadedContent=""
            loadingContent={
              <div>
                <EuiFlexGroup aria-hidden="true">
                  <EuiFlexItem grow={false}>
                    <EuiSkeletonRectangle width={36} height={36} borderRadius="m" />
                  </EuiFlexItem>
                  <EuiFlexItem>
                    <EuiFlexGroup direction="column" gutterSize="xs">
                      <EuiFlexItem>
                        <EuiSkeletonRectangle width={140} height={16} borderRadius="m" />
                      </EuiFlexItem>
                      <EuiFlexItem>
                        <EuiSkeletonRectangle width={80} height={16} borderRadius="m" />
                      </EuiFlexItem>
                    </EuiFlexGroup>
                  </EuiFlexItem>
                </EuiFlexGroup>
              </div>
            }
          />
        ),
      }));
    }
    // TODO: Handle error and empty states.
    if (status === 'error' || status === 'empty') {
      return [];
    }
    return rows.map((row) => {
      const id = getString(row, 'entity.id') ?? '';
      const name = getString(row, 'entity.name') ?? id;
      const rawType = getString(row, ENTITY_TYPE_FIELD);
      const entityType = isEntityType(rawType) ? rawType : undefined;
      const watchlistNames = toStringArray(row[WATCHLISTS_FIELD]).flatMap(
        (watchlistId) => watchlistNameById.get(watchlistId) ?? []
      );
      const change = row[RISK_SCORE_CHANGE_FIELD];

      return {
        id,
        isClickable: true,
        content: (
          <RiskiestEntityRow
            name={name}
            entityType={entityType}
            riskScore={getNumber(row, RISK_SCORE_NORM_FIELD)}
            riskScoreChange={typeof change === 'number' ? change : null}
            canReadRisk={canReadRisk}
            alertCount={canReadAlerts ? getNumber(row, ALERT_COUNT_FIELD) : undefined}
            watchlistNames={watchlistNames}
            criticality={row[CRITICALITY_FIELD]}
            timeRange={timeRange}
            onOpen={() => openEntity(row, 'resolved')}
            onInvestigateInTimeline={
              investigateEntityInTimeline && (() => investigateEntityInTimeline(row))
            }
            onOpenInGraph={
              canOpenGraph
                ? () =>
                    openInGraph({
                      entityIds: [id],
                      label: name,
                      entryPoint: 'overview_riskiest_entities',
                      originatingEntity: { entityType: rawType },
                      mode: 'resolved',
                    })
                : undefined
            }
          />
        ),
      };
    });
  };

  return (
    <OverviewSection
      title={RISKIEST_ENTITIES_TITLE}
      subtitle={getSubtitle()}
      action={
        canOpenGraph && graphEntities.length > 0 ? (
          <EuiButton
            size="s"
            color="text"
            iconType="graphApp"
            onClick={() =>
              openInGraph({
                entityIds: graphEntities.map(({ entityId }) => entityId),
                label: RISKIEST_ENTITIES_TITLE,
                entryPoint: 'overview_riskiest_entities',
                mode: 'resolved',
              })
            }
          >
            {INVESTIGATE_IN_RISK_GRAPH}
          </EuiButton>
        ) : undefined
      }
      rows={getRows()}
    />
  );
};
