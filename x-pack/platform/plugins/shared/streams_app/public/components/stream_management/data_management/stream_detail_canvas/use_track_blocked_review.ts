/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef } from 'react';
import { useKibana } from '../../../../hooks/use_kibana';
import type { UnitProblem } from '../../../../services/unit_problems';
import { safeTrack } from '../../../../telemetry/safe_track';
import { toClientProblemCodes, toDiagnosticCodes } from '../../../../telemetry/unit_value_sets';
import type { UnitReviewCheck } from './use_unit_review_check';

const getCheckErrorCodes = (check: Extract<UnitReviewCheck, { status: 'invalid' }>): string[] => {
  if (check.requestFailed) {
    return ['request_failed'];
  }
  return check.codes.length > 0 ? toDiagnosticCodes(check.codes) : ['other'];
};

export const useTrackBlockedReview = ({
  isReviewOpen,
  problems,
  check,
}: {
  isReviewOpen: boolean;
  problems: UnitProblem[];
  check: UnitReviewCheck;
}): void => {
  const {
    services: { telemetryClient },
  } = useKibana();
  const hasReported = useRef(false);

  useEffect(() => {
    if (!isReviewOpen) {
      hasReported.current = false;
      return;
    }
    if (hasReported.current) {
      return;
    }
    if (problems.length > 0) {
      hasReported.current = true;
      safeTrack(() =>
        telemetryClient.trackConfigSaveFailed({
          stage: 'validate',
          error_codes: toClientProblemCodes(problems),
          error_count: problems.length,
          surface: 'canvas',
        })
      );
      return;
    }
    if (check.status === 'invalid') {
      hasReported.current = true;
      safeTrack(() =>
        telemetryClient.trackConfigSaveFailed({
          stage: 'validate',
          error_codes: getCheckErrorCodes(check),
          error_count: Math.max(check.errorCount, 1),
          surface: 'canvas',
        })
      );
    }
  }, [check, isReviewOpen, problems, telemetryClient]);
};
