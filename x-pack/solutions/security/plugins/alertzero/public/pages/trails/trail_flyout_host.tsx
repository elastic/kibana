/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import { TrailFlyout } from './trail_flyout';
import { getEffectivePin, getPinUrlState } from './trail_url_state';
import type { TrailUrlState, TrailView } from './trail_url_state';

type HostState = Pick<TrailUrlState, 'trail' | 'alert' | 'pin' | 'onlyPath' | 'view'>;

interface TrailFlyoutHostProps {
  /** The alert whose trail opens, pinned, on the Summary tab. */
  alertId: string;
  onClose: () => void;
}

/**
 * The trail flyout for one alert, outside AlertZero's own pages. It keeps the view, the pin and
 * "only this path" in component state instead of the URL, and follows the URL's pin rules
 * (`getPinUrlState`) so an unpinned alert-opened trail keeps showing the run it resolved to.
 */
export const TrailFlyoutHost: React.FC<TrailFlyoutHostProps> = ({ alertId, onClose }) => {
  const [{ trail, alert, pin, onlyPath, view }, setState] = useState<HostState>({
    alert: alertId,
    onlyPath: false,
    view: 'summary',
  });

  const onViewChange = useCallback(
    (nextView: TrailView) => setState((state) => ({ ...state, view: nextView })),
    []
  );
  const onOnlyPathChange = useCallback(
    (nextOnlyPath: boolean) => setState((state) => ({ ...state, onlyPath: nextOnlyPath })),
    []
  );
  const onPinChange = useCallback(
    (pinnedAlertId: string | undefined, resolvedBatchId: string) =>
      setState((state) => ({
        ...state,
        ...getPinUrlState(state, resolvedBatchId, pinnedAlertId),
      })),
    []
  );

  return (
    <TrailFlyout
      batchExecutionId={trail}
      alertId={alert}
      view={view}
      onViewChange={onViewChange}
      pinnedAlertId={getEffectivePin({ pin, alert })}
      onPinChange={onPinChange}
      onlyPath={onlyPath}
      onOnlyPathChange={onOnlyPathChange}
      onClose={onClose}
    />
  );
};
