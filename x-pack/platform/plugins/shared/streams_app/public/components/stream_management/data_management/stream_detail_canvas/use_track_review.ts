/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef } from 'react';
import { useKibana } from '../../../../hooks/use_kibana';
import type { UnitChange } from '../../../../services/unit_changes';
import type { UnitProblem } from '../../../../services/unit_problems';
import { safeTrack } from '../../../../telemetry/safe_track';
import {
  toChangedNodeTypes,
  toClientProblemCodes,
  toDiagnosticCodes,
} from '../../../../telemetry/unit_value_sets';
import type { UnitReviewCheck } from './use_unit_review_check';

const getCheckErrorCodes = (check: Extract<UnitReviewCheck, { status: 'invalid' }>): string[] => {
  if (check.requestFailed) {
    return ['request_failed'];
  }
  return check.codes.length > 0 ? toDiagnosticCodes(check.codes) : ['other'];
};

/**
 * Opening a review with changes is the first save attempt, and each accepted retry adds one. A
 * review that blocks Save reports its failure once, after the attempt. Returns the tracked save.
 */
export const useTrackReview = ({
  isReviewOpen,
  changes,
  problems,
  check,
  saveFromReview,
}: {
  isReviewOpen: boolean;
  changes: UnitChange[];
  problems: UnitProblem[];
  check: UnitReviewCheck;
  saveFromReview: () => boolean;
}): (() => void) => {
  const {
    services: { telemetryClient },
  } = useKibana();
  const latestChanges = useRef(changes);
  latestChanges.current = changes;
  const hasReportedOpen = useRef(false);
  const hasReportedBlocked = useRef(false);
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
      hasReportedBlocked.current = false;
      hasSaveStarted.current = false;
      return;
    }
    if (!hasReportedOpen.current && changes.length > 0) {
      hasReportedOpen.current = true;
      reportAttempt();
    }
    if (hasReportedBlocked.current) {
      return;
    }
    if (problems.length > 0) {
      hasReportedBlocked.current = true;
      safeTrack(() =>
        telemetryClient.trackConfigSaveFailed({
          stage: 'validate',
          error_codes: toClientProblemCodes(problems),
          error_count: problems.length,
          surface: 'canvas',
        })
      );
    } else if (check.status === 'invalid') {
      hasReportedBlocked.current = true;
      safeTrack(() =>
        telemetryClient.trackConfigSaveFailed({
          stage: 'validate',
          error_codes: getCheckErrorCodes(check),
          error_count: Math.max(check.errorCount, 1),
          surface: 'canvas',
        })
      );
    }
  }, [changes, check, isReviewOpen, problems, reportAttempt, telemetryClient]);

  return useCallback(() => {
    if (!saveFromReview()) {
      return;
    }
    // The first accepted Save is the attempt that opening the review counted.
    if (hasSaveStarted.current) {
      reportAttempt();
    }
    hasSaveStarted.current = true;
  }, [reportAttempt, saveFromReview]);
};
