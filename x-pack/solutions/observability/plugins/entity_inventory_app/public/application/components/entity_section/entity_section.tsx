/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiAccordion,
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIconTip,
  EuiPanel,
  EuiText,
  EuiTitle,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import type { InventoryType, UnsupportedMetric } from '@kbn/entity-inventory-plugin/common';
import type { OnMissingAlertCountsChange } from '../../hooks/use_alert_counts_toast';
import { hasMissingAlertCounts } from '../../hooks/use_alert_counts_toast';
import { useEntityList } from '../../hooks/use_entity_list';
import { useIsNearViewport } from '../../hooks/use_is_near_viewport';
import { getEntitiesWithAlertsCount } from '../../utils/alert_counts';
import type { SourceProblem } from '../../utils/list_source_problems';
import { listSourceProblems } from '../../utils/list_source_problems';
import { EntityTable } from '../entity_table/entity_table';
import {
  ENTITIES_WITH_ALERTS_COUNT_LABEL,
  ENTITY_COUNT_LABEL,
  getEntityCountValue,
  getListWarningsTitle,
  getSourceProblemText,
  getUnsupportedMetricText,
} from './translations';

/** Warning icon whose tooltip lists each problem with a source, then the metrics the plan engine could not compute. */
const ListWarningsIndicator = ({
  problems,
  unsupportedMetrics,
}: {
  problems: readonly SourceProblem[];
  unsupportedMetrics: readonly UnsupportedMetric[];
}) => {
  const title = getListWarningsTitle({
    hasProblems: problems.length > 0,
    hasUnsupportedMetrics: unsupportedMetrics.length > 0,
  });
  return (
    <EuiIconTip
      type="warning"
      color="warning"
      title={title}
      aria-label={title}
      content={
        <ul>
          {/* Both plans of one source can fail, so an index pattern can appear twice. */}
          {problems.map((problem, index) => (
            <li key={`problem-${index}`}>{getSourceProblemText(problem)}</li>
          ))}
          {unsupportedMetrics.map((metric, index) => (
            <li key={`unsupported-${index}`}>{getUnsupportedMetricText(metric)}</li>
          ))}
        </ul>
      }
      iconProps={{ 'data-test-subj': 'entityInventoryListWarningsIndicator' }}
    />
  );
};

export interface EntitySectionProps {
  entityType: InventoryType;
  onTruncatedChange: (truncated: boolean) => void;
  /** Called with the section's type id while its list misses alert counts, and when it no longer does. */
  onMissingAlertCountsChange: OnMissingAlertCountsChange;
}

export const EntitySection = ({
  entityType,
  onTruncatedChange,
  onMissingAlertCountsChange,
}: EntitySectionProps) => {
  const { type, name } = entityType;
  const accordionId = useGeneratedHtmlId({ prefix: 'entityInventoryTypeSection' });
  const [panelElement, setPanelElement] = useState<HTMLDivElement | null>(null);
  // The list is requested once the section is in or near the viewport, and a loaded list is kept
  // when it scrolls out. Until then the section shows its loading skeleton and no count.
  const isNearViewport = useIsNearViewport(panelElement);
  const listResult = useEntityList(type, { enabled: isNearViewport });
  const { data: list, loading, error } = listResult;
  const { euiTheme } = useEuiTheme();
  const countDividerStyle = css({
    display: 'inline-block',
    blockSize: euiTheme.size.base,
    borderInlineStart: euiTheme.border.thin,
    marginInline: euiTheme.size.s,
  });
  const { truncated } = list;
  const [detailsSourceProblems, setDetailsSourceProblems] = useState<SourceProblem[]>([]);
  const sourceProblems = [...listSourceProblems(list), ...detailsSourceProblems];
  const showEntityCount = !error && (!loading || list.rows.length > 0);
  const showWarnings = sourceProblems.length > 0 || list.unsupportedMetrics.length > 0;
  const isMissingAlertCounts = hasMissingAlertCounts(list);
  const entitiesWithAlertsCount = getEntitiesWithAlertsCount(list);

  useEffect(() => {
    if (!truncated) {
      return;
    }
    onTruncatedChange(true);
    return () => onTruncatedChange(false);
  }, [truncated, onTruncatedChange]);

  useEffect(() => {
    if (!isMissingAlertCounts) {
      return;
    }
    onMissingAlertCountsChange(type, true);
    return () => onMissingAlertCountsChange(type, false);
  }, [isMissingAlertCounts, type, onMissingAlertCountsChange]);

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="m"
      panelRef={setPanelElement}
      data-test-subj="entityInventoryTypeSection"
      data-entity-type={type}
    >
      <EuiAccordion
        id={accordionId}
        initialIsOpen
        buttonContent={
          <EuiTitle size="xs">
            <h3>{name}</h3>
          </EuiTitle>
        }
        extraAction={
          showEntityCount && (
            <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
              {showWarnings && (
                <EuiFlexItem grow={false}>
                  <ListWarningsIndicator
                    problems={sourceProblems}
                    unsupportedMetrics={list.unsupportedMetrics}
                  />
                </EuiFlexItem>
              )}
              <EuiFlexItem grow={false}>
                <EuiText size="s">{ENTITY_COUNT_LABEL}</EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiBadge color="hollow" data-test-subj="entityInventoryTypeSectionCount">
                  {getEntityCountValue({ count: list.rows.length, truncated })}
                </EuiBadge>
              </EuiFlexItem>
              {entitiesWithAlertsCount && (
                <>
                  <EuiFlexItem grow={false}>
                    <span
                      aria-hidden
                      css={countDividerStyle}
                      data-test-subj="entityInventoryTypeSectionCountDivider"
                    />
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiText size="s">{ENTITIES_WITH_ALERTS_COUNT_LABEL}</EuiText>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiBadge
                      color={entitiesWithAlertsCount.count > 0 ? 'danger' : 'hollow'}
                      data-test-subj="entityInventoryTypeSectionAlertCount"
                    >
                      {getEntityCountValue(entitiesWithAlertsCount)}
                    </EuiBadge>
                  </EuiFlexItem>
                </>
              )}
            </EuiFlexGroup>
          )
        }
        paddingSize="s"
      >
        <EntityTable
          entityType={entityType}
          listResult={listResult}
          onDetailsSourceProblemsChange={setDetailsSourceProblems}
        />
      </EuiAccordion>
    </EuiPanel>
  );
};
