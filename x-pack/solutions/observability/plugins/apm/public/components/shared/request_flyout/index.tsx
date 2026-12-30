/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import type { Environment } from '../../../../common/environment_rt';
import { TimeRangeMetadataContextProvider } from '../../../context/time_range_metadata/time_range_metadata_context';
import { useTimeRange } from '../../../hooks/use_time_range';
import { REQUEST_FLYOUT_EBT_ACTIONS, REQUEST_FLYOUT_EBT_ELEMENTS } from './ebt_constants';
import { RequestFlyoutLevel } from './request_flyout_level';
import { RequestFlyoutContextProvider, type RequestFlyoutDeps } from './request_flyout_context';
import {
  hasMetrics,
  type RequestFlyoutConnection,
  type RequestFlyoutNoMetricsConnection,
} from './types';

interface RequestFlyoutProps {
  /** Memoize it: a new object on every render re-renders the whole flyout. */
  deps: RequestFlyoutDeps;
  connection: RequestFlyoutConnection | RequestFlyoutNoMetricsConnection;
  /** The other direction of a bidirectional edge. The switch is shown only when this is set. */
  reverseConnection?: RequestFlyoutConnection | RequestFlyoutNoMetricsConnection | null;
  environment: Environment;
  rangeFrom: string;
  rangeTo: string;
  onClose: () => void;
}

export type { RequestFlyoutDeps };

/**
 * Flyout of a service map edge. The time range and environment are the ones of the map; its kuery
 * is not applied, the connection is already scoped to the source and the target.
 */
export function RequestFlyout({
  deps,
  connection,
  reverseConnection,
  environment,
  rangeFrom,
  rangeTo,
  onClose,
}: RequestFlyoutProps) {
  const { start, end } = useTimeRange({ rangeFrom, rangeTo });
  // Keyed by edge id. When only the other direction has metrics, open on that one.
  const [reversed, setReversed] = useState(
    () => !!reverseConnection && !hasMetrics(connection) && hasMetrics(reverseConnection)
  );
  const activeConnection = reversed && reverseConnection ? reverseConnection : connection;

  const filters = useMemo(
    () => ({ environment, start, end, rangeFrom, rangeTo }),
    [environment, start, end, rangeFrom, rangeTo]
  );
  const contextValue = useMemo(
    () => (hasMetrics(activeConnection) ? { deps, connection: activeConnection, filters } : null),
    [deps, activeConnection, filters]
  );

  // The main flyout and its child flyouts share one history key: they form one EUI flyout session.
  const historyKey = useMemo(() => Symbol('apmRequestFlyout'), []);

  const title = `${activeConnection.sourceLabel} → ${activeConnection.targetLabel}`;
  const otherDirection = reverseConnection && (reversed ? connection : reverseConnection);
  const directionLabel = otherDirection
    ? i18n.translate('xpack.apm.requestFlyout.switchDirectionAriaLabel', {
        defaultMessage: 'Switch to {source} → {target}',
        values: { source: otherDirection.sourceLabel, target: otherDirection.targetLabel },
      })
    : undefined;

  return (
    <RequestFlyoutContextProvider value={contextValue}>
      <TimeRangeMetadataContextProvider
        uiSettings={deps.core.uiSettings}
        start={start}
        end={end}
        kuery=""
        useSpanName={false}
      >
        <RequestFlyoutLevel
          data-test-subj="requestFlyout"
          title={title}
          onClose={onClose}
          session="start"
          size="m"
          childSession="inherit"
          historyKey={historyKey}
          // Direction, not the title: a service and its queue can share a label (`orders → orders`).
          childFlyoutKey={reversed ? 'reverse' : 'forward'}
          flyoutMenuProps={
            directionLabel
              ? {
                  trailingActions: [
                    {
                      iconType: 'merge',
                      'aria-label': directionLabel,
                      toolTipContent: directionLabel,
                      'data-test-subj': 'requestFlyoutDirectionSwitch',
                      onClick: () => setReversed((current) => !current),
                      ...getEbtProps({
                        action: REQUEST_FLYOUT_EBT_ACTIONS.SWITCH_DIRECTION,
                        element: REQUEST_FLYOUT_EBT_ELEMENTS.DIRECTION_SWITCH,
                      }),
                    },
                  ],
                }
              : undefined
          }
        />
      </TimeRangeMetadataContextProvider>
    </RequestFlyoutContextProvider>
  );
}
