/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import type { EcsSecurityExtension as Ecs } from '@kbn/securitysolution-ecs';
import { ActionIconItem } from '../common/components/header_actions/action_icon_item';
import { useKibana } from '../common/lib/kibana';
import { useSpaceId } from '../common/hooks/use_space_id';
import { getAlertEsql, getAlertTimeRange } from './esql';
import { sendToDiscoverCompanion } from './send_to_discover_companion';

const INVESTIGATE_IN_DISCOVER = 'Investigate in Discover';

interface InvestigateInDiscoverActionProps {
  ecsRowData: Ecs;
  ariaLabel?: string;
}

/**
 * POC: "Investigate in Discover" alert row action. Starts a new investigation (a new Discover tab)
 * in the companion Discover browser tab, mirroring "Investigate in timeline".
 */
export const InvestigateInDiscoverAction = React.memo<InvestigateInDiscoverActionProps>(
  ({ ecsRowData, ariaLabel = INVESTIGATE_IN_DISCOVER }) => {
    const { share, notifications } = useKibana().services;
    const spaceId = useSpaceId() ?? 'default';

    const onClick = useCallback(() => {
      const ruleName = ecsRowData.kibana?.alert?.rule?.name?.[0];
      const label = ruleName ? `Alert: ${ruleName}` : `Alert ${ecsRowData._id.slice(0, 8)}`;
      const esql = getAlertEsql(spaceId, ecsRowData._id);
      const timeRange = getAlertTimeRange(ecsRowData.timestamp);

      // Not awaited on purpose: the toast/console report is all the caller needs
      void sendToDiscoverCompanion({
        request: { type: 'openTab', esql, label, timeRange },
        getFallbackLocatorParams: async () => ({
          query: { esql },
          timeRange,
          tab: { id: 'new', label },
        }),
        share,
        notifications,
      });
    }, [ecsRowData, spaceId, share, notifications]);

    return (
      <ActionIconItem
        ariaLabel={ariaLabel}
        content={INVESTIGATE_IN_DISCOVER}
        dataTestSubj="investigate-in-discover"
        iconType="discoverApp"
        onClick={onClick}
      />
    );
  }
);

InvestigateInDiscoverAction.displayName = 'InvestigateInDiscoverAction';
