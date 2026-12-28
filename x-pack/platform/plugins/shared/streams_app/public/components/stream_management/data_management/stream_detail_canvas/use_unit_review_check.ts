/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import { useAbortableAsync } from '@kbn/react-hooks';
import { isHttpFetchError } from '@kbn/server-route-repository-client';
import type { StreamsUnit } from '@kbn/streams-schema';
import {
  getRemoteClusterUncheckedText,
  isUnitRevision,
  type UnitConflict,
  type UnitRepository,
} from '../../../../services/unit_repository';
import type { UnitSaveRequest } from './state_management/unit_save_request';

/**
 * Only `invalid` blocks Save. `conflict` marks a saved Map that changed, and `requestRejected`
 * an HTTP refusal, which gives no verdict on it.
 */
export type UnitReviewCheck =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'valid'; warnings: string[]; conflict?: UnitConflict }
  | {
      status: 'invalid';
      errors: string[];
      warnings: string[];
      conflict?: UnitConflict;
      requestRejected?: true;
    }
  | { status: 'unavailable' };

const IDLE: UnitReviewCheck = { status: 'idle' };
const RUNNING: UnitReviewCheck = { status: 'running' };

const INVALID_FALLBACK = i18n.translate('xpack.streams.canvas.reviewModal.checkInvalidFallback', {
  defaultMessage: 'The map is not valid.',
});

const TOO_LARGE = i18n.translate('xpack.streams.canvas.reviewModal.checkTooLarge', {
  defaultMessage: 'The map is too large to save. Remove some components and try again.',
});

const unique = (messages: string[]): string[] => [...new Set(messages)];

const isError = ({ severity }: StreamsUnit.Diagnostic): boolean => severity === 'error';

// Without a usable revision there is nothing to confirm, so Save stays tied to the loaded Map.
const toConflict = ({
  unit_changed: unitChanged,
  current_revision: currentRevision,
}: StreamsUnit.ValidateResponse): { conflict?: UnitConflict } =>
  unitChanged === true && (currentRevision === null || isUnitRevision(currentRevision))
    ? { conflict: { currentRevision } }
    : {};

const toCheck = (response: StreamsUnit.ValidateResponse): UnitReviewCheck => {
  const { valid, diagnostics, remote_destinations_unverified: unverified = [] } = response;
  const warnings = unique([
    ...diagnostics.filter((diagnostic) => !isError(diagnostic)).map(({ message }) => message),
    ...unverified.map(getRemoteClusterUncheckedText),
  ]);
  if (valid) {
    return { status: 'valid', warnings, ...toConflict(response) };
  }
  const errors = unique(diagnostics.filter(isError).map(({ message }) => message));
  return {
    status: 'invalid',
    errors: errors.length ? errors : [INVALID_FALLBACK],
    warnings,
    ...toConflict(response),
  };
};

// The PUT refuses the same body with the same 400, 403 or 413, so these block Save. A proxy can
// answer 413 without Kibana's JSON body, so the HTTP status comes first.
const toFailedCheck = (error: Error): UnitReviewCheck => {
  if (!isHttpFetchError(error)) {
    return { status: 'unavailable' };
  }
  switch (error.response?.status ?? error.body?.statusCode) {
    case 400:
    case 403:
      return {
        status: 'invalid',
        errors: [error.body?.message ?? error.message],
        warnings: [],
        requestRejected: true,
      };
    case 413:
      return { status: 'invalid', errors: [TOO_LARGE], warnings: [], requestRejected: true };
    default:
      return { status: 'unavailable' };
  }
};

/** Runs the server checks of a Save on the body the Save would send, and aborts when `enabled` turns false. */
export const useUnitReviewCheck = ({
  enabled,
  request,
  validate,
  onDiagnostics,
}: {
  enabled: boolean;
  request: UnitSaveRequest;
  validate: UnitRepository['validate'];
  onDiagnostics: (diagnostics: StreamsUnit.Diagnostic[]) => void;
}): UnitReviewCheck => {
  const { value, error, loading } = useAbortableAsync(
    ({ signal }) => {
      if (!enabled) {
        return undefined;
      }
      const { unit, secrets } = request;
      return validate(unit, secrets, signal);
    },
    [enabled, request, validate]
  );

  useEffect(() => {
    // A valid answer clears the marks an earlier invalid one left.
    if (value) {
      onDiagnostics(value.valid ? [] : value.diagnostics.filter(isError));
    }
  }, [onDiagnostics, value]);

  return useMemo(() => {
    if (!enabled) {
      return IDLE;
    }
    if (loading) {
      return RUNNING;
    }
    if (error) {
      return toFailedCheck(error);
    }
    return value ? toCheck(value) : RUNNING;
  }, [enabled, error, loading, value]);
};
