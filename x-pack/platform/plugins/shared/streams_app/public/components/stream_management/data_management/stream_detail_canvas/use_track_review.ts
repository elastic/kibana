/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef } from 'react';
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
 * Reports each opening of the review once, and once more when the review blocks Save. The canvas
 * machine reports the save attempts, because only it knows which Save clicks are accepted.
 */
export const useTrackReview = ({
  isReviewOpen,
  changes,
  problems,
  check,
}: {
  isReviewOpen: boolean;
  changes: UnitChange[];
  problems: UnitProblem[];
  check: UnitReviewCheck;
}): void => {
  const {
    services: { telemetryClient },
  } = useKibana();
  const hasReportedOpen = useRef(false);
  const hasReportedBlocked = useRef(false);

  useEffect(() => {
    if (!isReviewOpen) {
      hasReportedOpen.current = false;
      hasReportedBlocked.current = false;
      return;
    }
    if (!hasReportedOpen.current) {
      hasReportedOpen.current = true;
      safeTrack(() =>
        telemetryClient.trackConfigReviewOpened({
          surface: 'canvas',
          changed_node_types: toChangedNodeTypes(changes),
        })
      );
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
  }, [changes, check, isReviewOpen, problems, telemetryClient]);
};
