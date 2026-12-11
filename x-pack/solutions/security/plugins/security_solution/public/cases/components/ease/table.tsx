/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { PackageListItem } from '@kbn/fleet-plugin/common';
import { AlertsTable } from '@kbn/response-ops-alerts-table';
import type {
  AlertsTableImperativeApi,
  AlertsTableOnLoadedProps,
  BulkActionsConfig,
} from '@kbn/response-ops-alerts-table/types';
import React, { memo, useCallback, useMemo, useRef } from 'react';
import { useKibana } from '../../../common/lib/kibana';
import { useBulkAddToChatConfig } from '../../../agent_builder/hooks/use_bulk_add_to_chat_config';
import { useAgentBuilderAvailability } from '../../../agent_builder/hooks/use_agent_builder_availability';
import { ActionsCell } from '../../../detections/components/alert_summary/table/actions_cell';
import { CellValue } from '../../../detections/components/alert_summary/table/render_cell';
import { useBrowserFields } from '../../../data_view_manager/hooks/use_browser_fields';
import type { AdditionalTableContext } from '../../../detections/components/alert_summary/table/table';
import {
  ACTION_COLUMN_WIDTH,
  ALERT_TABLE_CONSUMERS,
  CASES_CONFIGURATION,
  columns,
  EuiDataGridStyleWrapper,
  GRID_STYLE,
  ROW_HEIGHTS_OPTIONS,
  RULE_TYPE_IDS,
  TOOLBAR_VISIBILITY,
} from '../../../detections/components/alert_summary/table/table';
import { useAdditionalBulkActions } from '../../../detections/hooks/alert_summary/use_additional_bulk_actions';

export interface TableProps {
  /**
   * DataView created for the alert summary page
   */
  dataView: DataView;
  /**
   * Id to pass down to the ResponseOps alerts table
   */
  id: string;
  /**
   * Callback fired when the alerts have been first loaded
   */
  onLoaded?: (props: AlertsTableOnLoadedProps) => void;
  /**
   * List of installed EASE integrations
   */
  packages: PackageListItem[];
  /**
   * Query that contains the id of the alerts to display in the table
   */
  query: Partial<Pick<NonNullable<QueryDslQueryContainer>, 'bool' | 'ids'>>;
  /**
   * Appended to the table's own bulk actions
   */
  additionalBulkActionItems?: BulkActionsConfig[];
  /**
   * Adds a "Remove from case" item to each row's actions menu
   */
  onRemoveFromCase?: (alertId: string) => void;
}

/**
 * Component used in the Cases page under Alerts tab, only in the EASE tier.
 * It leverages a lot of configurations and constants from the Alert summary page alerts table, and renders the ResponseOps AlertsTable.
 */
export const Table = memo((props: TableProps) => {
  const { dataView, id, onLoaded, packages, query, additionalBulkActionItems, onRemoveFromCase } =
    props;
  const {
    services: {
      agentBuilder,
      application,
      cases,
      data,
      fieldFormats,
      http,
      licensing,
      notifications,
      rendering,
      settings,
    },
  } = useKibana();
  const services = useMemo(
    () => ({
      agentBuilder,
      application,
      cases,
      data,
      http,
      notifications,
      rendering,
      fieldFormats,
      licensing,
      settings,
    }),
    [
      agentBuilder,
      application,
      cases,
      data,
      fieldFormats,
      http,
      licensing,
      notifications,
      rendering,
      settings,
    ]
  );

  const browserFields = useBrowserFields(dataView);

  const { isAgentBuilderEnabled } = useAgentBuilderAvailability();
  const { config: bulkAddToChatConfig, modal: bulkAddToChatModal } =
    useBulkAddToChatConfig('bulk_alerts_cases');
  const maybeBulkAddToChatConfig = isAgentBuilderEnabled ? bulkAddToChatConfig : undefined;

  const additionalContext: AdditionalTableContext = useMemo(
    () => ({ packages, onRemoveFromCase }),
    [packages, onRemoveFromCase]
  );

  const refetchRef = useRef<AlertsTableImperativeApi>(null);
  const refetch = useCallback(() => {
    refetchRef.current?.refresh();
  }, []);

  const bulkActions = useAdditionalBulkActions({
    refetch,
    additionalItems: additionalBulkActionItems,
  });

  const runtimeMappings = useMemo(() => dataView.getRuntimeMappings(), [dataView]);

  return (
    <>
      <EuiDataGridStyleWrapper>
        <AlertsTable
          actionsColumnWidth={ACTION_COLUMN_WIDTH}
          additionalBulkActions={bulkActions}
          additionalContext={additionalContext}
          browserFields={browserFields}
          casesConfiguration={CASES_CONFIGURATION}
          columns={columns}
          consumers={ALERT_TABLE_CONSUMERS}
          gridStyle={GRID_STYLE}
          id={id}
          isMutedAlertsEnabled={false}
          onLoaded={onLoaded}
          query={query}
          ref={refetchRef}
          renderActionsCell={ActionsCell}
          renderCellValue={CellValue}
          rowHeightsOptions={ROW_HEIGHTS_OPTIONS}
          ruleTypeIds={RULE_TYPE_IDS}
          runtimeMappings={runtimeMappings}
          services={services}
          toolbarVisibility={TOOLBAR_VISIBILITY}
          bulkAddToChatConfig={maybeBulkAddToChatConfig}
        />
      </EuiDataGridStyleWrapper>
      {bulkAddToChatModal}
    </>
  );
});

Table.displayName = 'Table';
