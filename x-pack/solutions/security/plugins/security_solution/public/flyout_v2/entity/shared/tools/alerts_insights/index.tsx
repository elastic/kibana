/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback } from 'react';

import { noop } from 'lodash/fp';
import {
  EntityIdentifierFields,
  EntityType,
} from '../../../../../../common/entity_analytics/types';
import { ToolsFlyoutHeader } from '../../../../shared/components/tools_flyout_header';
import { EntityIconByType } from '../../../../../entity_analytics/components/entity_store/entity_icon_by_type';
import { AlertsDetailsTable } from '../../../../../cloud_security_posture/components/csp_details/alerts_findings_details_table';
import type { CloudPostureEntityIdentifier } from '../../../../../cloud_security_posture/components/entity_insight';
import { useFlyoutApi } from '../../../../use_flyout_api';
import { cellActionRenderer } from '../../../../shared/components/cell_actions';
import { ALERTS_INSIGHTS_TITLE } from '../../../../shared/constants/flyout_titles';
import { getAlertHistoryTitle } from '../../../../document/main/utils/get_header_title';
import { ALERTS_INSIGHTS_TOOL_TEST_ID } from './test_ids';
import { FLYOUT_ORIGIN } from '../../../../../common/lib/telemetry';
import type { EntityViewMode } from '../../../../../../common/entity_analytics/entity_store/resolution_group';
import { ToolsFlyoutHeaderContainer } from '../../../../shared/components/tools_flyout_header_container';

const TITLE = ALERTS_INSIGHTS_TITLE;

const ICON_TYPE = EntityIconByType;
const FIELD: Record<
  EntityType.host | EntityType.user | EntityType.service | EntityType.generic,
  CloudPostureEntityIdentifier
> = {
  [EntityType.host]: EntityIdentifierFields.hostName,
  [EntityType.user]: EntityIdentifierFields.userName,
  [EntityType.service]: EntityIdentifierFields.serviceName,
  // `related.entity` carries the entity id used to filter alerts for generic entities.
  [EntityType.generic]: 'related.entity',
};

export interface AlertsInsightsProps {
  /** Which entity type this tool is scoped to. Controls the icon, query field, and entity type passed to the table. */
  entityType: EntityType.host | EntityType.user | EntityType.service | EntityType.generic;
  /** Field value used to query alerts — e.g. `host.name` for hosts, the entity id for generic. */
  value: string;
  /** Canonical Entity Store v2 id (`entity.id`) when already resolved. */
  entityId?: string;
  /**
   * Entity-store lookup mode of the originating entity flyout. In `resolved` mode the table also
   * covers the entities that resolve to `entityId`. Defaults to `single`.
   */
  mode?: EntityViewMode;
  /**
   * Scope of the originating panel.
   */
  scopeId?: string;
  /** Opens the originating entity flyout as a child. */
  onShowEntity?: () => void;
}

export const AlertsInsights = memo(
  ({ entityType, value, entityId, mode, scopeId, onShowEntity }: AlertsInsightsProps) => {
    const { openDocumentFlyoutFromIndexAsChild } = useFlyoutApi();

    const onExpandAlert = useCallback(
      (eventId: string, indexName: string, ruleName?: string) => {
        openDocumentFlyoutFromIndexAsChild({
          documentId: eventId,
          indexName,
          renderCellActions: cellActionRenderer,
          onAlertUpdated: noop,
          origin: FLYOUT_ORIGIN.ALERTS_INSIGHTS_ALERT,
          title: getAlertHistoryTitle(ruleName),
        });
      },
      [openDocumentFlyoutFromIndexAsChild]
    );

    return (
      <>
        <ToolsFlyoutHeaderContainer hasBorder>
          <ToolsFlyoutHeader
            title={TITLE}
            onTitleClick={onShowEntity}
            label={value}
            iconType={ICON_TYPE[entityType]}
          />
        </ToolsFlyoutHeaderContainer>
        <div className="eui-yScroll" data-test-subj={ALERTS_INSIGHTS_TOOL_TEST_ID}>
          <AlertsDetailsTable
            field={FIELD[entityType]}
            value={value}
            entityId={entityId}
            mode={mode}
            scopeId={scopeId}
            // The alerts table only resolves host/user/service entity types; for generic it relies
            // on the `field`/`value` filter (`related.entity`) instead.
            entityType={entityType === EntityType.generic ? undefined : entityType}
            onShowAlert={onExpandAlert}
          />
        </div>
      </>
    );
  }
);

AlertsInsights.displayName = 'AlertsInsights';
