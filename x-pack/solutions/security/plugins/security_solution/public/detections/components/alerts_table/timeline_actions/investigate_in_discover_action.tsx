/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import type { EcsSecurityExtension as Ecs } from '@kbn/securitysolution-ecs';
import {
  DISCOVER_SIDEBAR_APP_ID,
  type DiscoverSidebarActions,
  type DiscoverSidebarState,
} from '@kbn/discover-plugin/public';
import { ActionIconItem } from '../../../../common/components/header_actions/action_icon_item';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { DEFAULT_ALERTS_INDEX } from '../../../../../common/constants';

const HOUR_MS = 60 * 60 * 1000;

const quote = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * POC: builds a new ES|QL investigation for an alert: the alert itself plus the source events of
 * the same host (or user), one hour around the alert.
 */
export const buildAlertInvestigationEsql = (ecsRowData: Ecs, spaceId: string) => {
  const alertsIndex = `${DEFAULT_ALERTS_INDEX}-${spaceId}`;
  const conditions = [`_id == ${quote(ecsRowData._id)}`];
  const hostName = ecsRowData.host?.name?.[0];
  const userName = ecsRowData.user?.name?.[0];
  if (hostName) conditions.push(`host.name == ${quote(hostName)}`);
  else if (userName) conditions.push(`user.name == ${quote(userName)}`);

  return [
    `FROM ${alertsIndex}, logs-* METADATA _id, _index`,
    `  | WHERE ${conditions.join(' OR ')}`,
    '  | SORT @timestamp DESC',
    '  | LIMIT 500',
  ].join('\n');
};

const getTimeRangeAround = (timestamp?: string) => {
  const ts = timestamp ? Date.parse(timestamp) : NaN;
  if (Number.isNaN(ts)) return undefined;
  return {
    from: new Date(ts - HOUR_MS).toISOString(),
    to: new Date(ts + HOUR_MS).toISOString(),
  };
};

export const InvestigateInDiscoverAction = React.memo(
  ({ ecsRowData, ariaLabel }: { ecsRowData?: Ecs | null; ariaLabel?: string }) => {
    const { chrome } = useKibana().services;
    const spaceId = useSpaceId() ?? 'default';

    const onClick = useCallback(() => {
      if (!ecsRowData) return;
      chrome.sidebar
        .getApp<DiscoverSidebarState, DiscoverSidebarActions>(DISCOVER_SIDEBAR_APP_ID)
        .actions.investigate({
          esql: buildAlertInvestigationEsql(ecsRowData, spaceId),
          // the alerts table ECS row carries `@timestamp` as an array, not `timestamp`
          timeRange: getTimeRangeAround(
            ecsRowData.timestamp ??
              (ecsRowData as unknown as { '@timestamp'?: string[] })['@timestamp']?.[0]
          ),
        });
    }, [chrome.sidebar, ecsRowData, spaceId]);

    return (
      <ActionIconItem
        ariaLabel={ariaLabel ?? 'Investigate in Discover'}
        content="Investigate in Discover"
        dataTestSubj="investigate-in-discover"
        iconType="discoverApp"
        onClick={onClick}
        isDisabled={!ecsRowData}
      />
    );
  }
);
InvestigateInDiscoverAction.displayName = 'InvestigateInDiscoverAction';
