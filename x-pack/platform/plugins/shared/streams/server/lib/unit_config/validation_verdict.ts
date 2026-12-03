/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import { StatusError } from '../streams/errors/status_error';

type UnitDiagnostic = StreamsUnit.Diagnostic;

export interface ValidationVerdict {
  valid: boolean;
  diagnostics: UnitDiagnostic[];
  compiled_config?: string;
}

/** A 400 that carries the diagnostics as `data`, which the route answers as `attributes.data`. */
export const unitValidationError = (diagnostics: UnitDiagnostic[]): StatusError => {
  const errorMessages = diagnostics
    .filter((diagnostic) => diagnostic.severity === 'error')
    .map((diagnostic) => diagnostic.message);
  const error = new StatusError(
    errorMessages.length > 0 ? errorMessages.join('; ') : 'Streams unit is invalid.',
    400
  );
  error.data = { valid: false, diagnostics };
  return error;
};

/** The diagnostics of an error built by `unitValidationError`, or undefined for any other error. */
export const getUnitValidationDiagnostics = (error: unknown): UnitDiagnostic[] | undefined => {
  if (!(error instanceof StatusError) || !isRecord(error.data) || error.data.valid !== false) {
    return undefined;
  }
  const { diagnostics } = error.data;
  return Array.isArray(diagnostics) ? diagnostics : undefined;
};

/**
 * The `{ valid, diagnostics }` verdict of the config distributor's `POST /v1/units/validate` and
 * `POST /v1/components/validate`, and of the preview service's 400 for a draft that does not
 * compile. Only the unit validate route adds `compiled_config`.
 */
export const parseValidationVerdict = (text: string): ValidationVerdict | undefined => {
  try {
    const parsed: unknown = JSON.parse(text);

    if (!isRecord(parsed) || typeof parsed.valid !== 'boolean') {
      return undefined;
    }

    const diagnostics = parsed.diagnostics;
    const compiledConfig = parsed.compiled_config;

    return {
      valid: parsed.valid,
      diagnostics: Array.isArray(diagnostics)
        ? diagnostics.flatMap((diagnostic) => {
            const mapped = toUnitDiagnostic(diagnostic);
            return mapped ? [mapped] : [];
          })
        : [],
      ...(typeof compiledConfig === 'string' ? { compiled_config: compiledConfig } : {}),
    };
  } catch {
    return undefined;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const toUnitDiagnostic = (value: unknown): UnitDiagnostic | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }

  const { severity, code, message, path, line, details } = value;

  if (
    (severity !== 'error' && severity !== 'warning' && severity !== 'info') ||
    typeof code !== 'string' ||
    typeof message !== 'string'
  ) {
    return undefined;
  }

  return {
    severity,
    code,
    message,
    ...(typeof path === 'string' ? { path } : {}),
    ...(typeof line === 'number' ? { line } : {}),
    ...(isDiagnosticDetails(details) ? { details } : {}),
  };
};

const isDiagnosticDetail = (value: unknown): value is StreamsUnit.DiagnosticDetail => {
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.every(isDiagnosticDetail);
  }
  return isRecord(value) && Object.values(value).every(isDiagnosticDetail);
};

/** The named values of a diagnostic; an empty object says nothing and is left out. */
const isDiagnosticDetails = (
  value: unknown
): value is NonNullable<StreamsUnit.Diagnostic['details']> =>
  isRecord(value) &&
  !Array.isArray(value) &&
  Object.keys(value).length > 0 &&
  isDiagnosticDetail(value);
