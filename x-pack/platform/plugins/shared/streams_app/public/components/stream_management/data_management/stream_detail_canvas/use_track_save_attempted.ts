/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef } from 'react';
import { useKibana } from '../../../../hooks/use_kibana';
import type { UnitChange } from '../../../../services/unit_changes';
import { safeTrack } from '../../../../telemetry/safe_track';
import { toChangedNodeTypes } from '../../../../telemetry/unit_value_sets';

/**
 * Reports an attempt when the review opens with changes. Returns the callback for an accepted Save
 * click: the first click belongs to that attempt, and each retry reports one more.
 */
export const useTrackSaveAttempted = ({
  isReviewOpen,
  changes,
}: {
  isReviewOpen: boolean;
  changes: UnitChange[];
}): (() => void) => {
  const {
    services: { telemetryClient },
  } = useKibana();
  const latestChanges = useRef(changes);
  latestChanges.current = changes;
  const hasReportedOpen = useRef(false);
  const hasSaveStarted = useRef(false);

  const reportAttempt = useCallback(
    () =>
      safeTrack(() =>
        telemetryClient.trackConfigSaveAttempted({
          surface: 'canvas',
          changed_node_types: toChangedNodeTypes(latestChanges.current),
        })
      ),
    [telemetryClient]
  );

  useEffect(() => {
    if (!isReviewOpen) {
      hasReportedOpen.current = false;
      hasSaveStarted.current = false;
      return;
    }
    if (hasReportedOpen.current || changes.length === 0) {
      return;
    }
    hasReportedOpen.current = true;
    reportAttempt();
  }, [changes, isReviewOpen, reportAttempt]);

  return useCallback(() => {
    if (!hasSaveStarted.current) {
      hasSaveStarted.current = true;
      return;
    }
    reportAttempt();
  }, [reportAttempt]);
};
