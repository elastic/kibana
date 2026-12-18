/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiProgress } from '@elastic/eui';
import { KbnWarningCallout } from '@kbn/ui-callout';
import type { InventoryType } from '@kbn/entity-inventory-plugin/common';
import { useEntityTablePreferences } from '../../context/entity_table_preferences_context';
import type { EntityListResult } from '../../hooks/use_entity_list';
import { getAlertCountsProblem } from '../../utils/alert_counts';
import type { SourceProblem } from '../../utils/list_source_problems';
import { listSourceProblems } from '../../utils/list_source_problems';
import { TableSkeleton } from '../table_skeleton/table_skeleton';
import { EntityDataGrid } from './entity_data_grid';
import { EntityTableEmpty, EntityTableLoadError } from '../entity_states/entity_states';
import { LOADING_ENTITIES_LABEL } from '../entity_states/translations';
import {
  ALERT_COUNTS_FAILED_TEXT,
  ALERT_COUNTS_FAILED_TITLE,
  ALERT_COUNTS_INCOMPLETE_TITLE,
} from './translations';

export interface EntityTableProps {
  entityType: InventoryType;
  listResult: EntityListResult;
  onDetailsSourceProblemsChange: (problems: SourceProblem[]) => void;
}

export const EntityTable = ({
  entityType,
  listResult,
  onDetailsSourceProblemsChange,
}: EntityTableProps) => {
  const { type, name } = entityType;
  const { data: list, loading, error, refresh } = listResult;
  const { preferences, onPreferencesChange } = useEntityTablePreferences(type);

  if (error && !loading) {
    return <EntityTableLoadError ebtDetail={type} message={error.message} onRetry={refresh} />;
  }

  const { rows } = list;
  const isEmpty = rows.length === 0;
  // An unusable count gets no callout: the grid leaves its column out by default.
  const alertCountsProblem = getAlertCountsProblem(list.alertCounts);

  if (loading && isEmpty) {
    return (
      <TableSkeleton
        contentAriaLabel={LOADING_ENTITIES_LABEL}
        dataTestSubj="entityInventoryTableSkeleton"
      />
    );
  }

  return (
    <EuiFlexGroup direction="column" gutterSize="s">
      {loading && (
        <EuiFlexItem grow={false}>
          <EuiProgress size="xs" color="accent" data-test-subj="entityInventoryTableReloading" />
        </EuiFlexItem>
      )}
      {!isEmpty && alertCountsProblem === 'incomplete' && (
        <EuiFlexItem grow={false}>
          <KbnWarningCallout
            size="s"
            title={ALERT_COUNTS_INCOMPLETE_TITLE}
            data-test-subj="entityInventoryAlertCountsIncompleteCallout"
          />
        </EuiFlexItem>
      )}
      {!isEmpty && alertCountsProblem === 'failed' && (
        <EuiFlexItem grow={false}>
          <KbnWarningCallout
            size="s"
            title={ALERT_COUNTS_FAILED_TITLE}
            text={ALERT_COUNTS_FAILED_TEXT}
            data-test-subj="entityInventoryAlertCountsFailedCallout"
          />
        </EuiFlexItem>
      )}
      <EuiFlexItem>
        {isEmpty ? (
          <EntityTableEmpty typeName={name} isIncomplete={listSourceProblems(list).length > 0} />
        ) : (
          <EntityDataGrid
            entityType={entityType}
            list={list}
            isListLoading={loading}
            preferences={preferences}
            onPreferencesChange={onPreferencesChange}
            onDetailsSourceProblemsChange={onDetailsSourceProblemsChange}
          />
        )}
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
