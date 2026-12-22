/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { NL_TO_ESQL_ROUTE } from '@kbn/esql-types';
import type { NlToEsqlResponse } from '@kbn/esql-types';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { useNlToEsqlCheck } from '../hooks/use_nl_to_esql_check';
import { reportEsqlError } from '../report_error';
import { nlErrorMessage } from './visor_i18n';
import type { ESQLEditorDeps, VisorNlResultHandler } from '../types';
import { VisorNlOutcome } from '../telemetry/telemetry_service';
import type { ESQLEditorTelemetryService } from '../telemetry/telemetry_service';

const INFERENCE_CONNECTORS_ROUTE = '/internal/inference/connectors';

let hasInferenceConnector: boolean | undefined;
let inferenceConnectorRequest: Promise<boolean> | undefined;

const loadHasInferenceConnector = (http: ESQLEditorDeps['core']['http']): Promise<boolean> => {
  inferenceConnectorRequest ??= http
    .get<{ connectors: unknown[] }>(INFERENCE_CONNECTORS_ROUTE)
    .then((res) => {
      hasInferenceConnector = res.connectors.length > 0;
      return hasInferenceConnector;
    })
    .catch(() => {
      hasInferenceConnector = false;
      return false;
    });
  return inferenceConnectorRequest;
};

/** Reads the HTTP status (absent for network errors) and the server's error code from a failed request. */
const getRequestErrorDetails = (error: unknown): { httpStatus?: number; errorCode?: string } => {
  const { response, body } = (error ?? {}) as {
    response?: { status?: unknown };
    body?: { attributes?: { code?: unknown } };
  };
  const status = response?.status;
  const code = body?.attributes?.code;
  return {
    httpStatus: typeof status === 'number' ? status : undefined,
    errorCode: typeof code === 'string' ? code : undefined,
  };
};

/** Drops the cached connector lookup so tests can change the result. */
export const clearInferenceConnectorCache = (): void => {
  hasInferenceConnector = undefined;
  inferenceConnectorRequest = undefined;
};

interface UseNlGenerationParams {
  query: string;
  onNlResult?: VisorNlResultHandler;
  onNlReject?: () => void;
  onUpdateAndSubmitQuery: (query: string) => void;
  telemetryService?: ESQLEditorTelemetryService;
}

export const useNlGeneration = ({
  query,
  onNlResult,
  onNlReject,
  onUpdateAndSubmitQuery,
  telemetryService,
}: UseNlGenerationParams) => {
  const { core } = useKibana<ESQLEditorDeps>().services;
  const isNlToEsqlEnabled = useNlToEsqlCheck();

  const [nlValue, setNlValue] = useState('');
  const [isNlLoading, setIsNlLoading] = useState(false);
  const [hasConnector, setHasConnector] = useState<boolean | undefined>(hasInferenceConnector);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!isNlToEsqlEnabled) return;
    let cancelled = false;
    loadHasInferenceConnector(core.http).then((available) => {
      if (!cancelled) {
        setHasConnector(available);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isNlToEsqlEnabled, core.http]);

  const trackNlResult = useCallback(
    (
      nlLength: number,
      contextQueryLength: number,
      startTime: number,
      success: boolean,
      errorCode?: string,
      generatedQueryLength?: number
    ) =>
      telemetryService?.trackVisorNlSubmitted({
        nlLength,
        contextQueryLength,
        success,
        durationMs: Date.now() - startTime,
        ...(errorCode ? { errorCode } : {}),
        ...(generatedQueryLength !== undefined ? { generatedQueryLength } : {}),
      }),
    [telemetryService]
  );

  const onStopGeneration = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsNlLoading(false);
    setNlValue('');
  }, []);

  const onNlSubmit = useCallback(async () => {
    const trimmed = nlValue.trim();
    if (!trimmed || isNlLoading) return;
    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    setIsNlLoading(true);
    const startTime = Date.now();
    let appliedContent = false;
    let isOutcomeTracked = false;
    // Reports what the user got, exactly once per submission.
    const trackOutcome = (
      outcome: VisorNlOutcome,
      details: { status?: string; errorCode?: string; httpStatus?: number; attempts?: number } = {}
    ) => {
      if (isOutcomeTracked) return;
      isOutcomeTracked = true;
      telemetryService?.trackVisorNlCompleted({
        outcome,
        durationMs: Date.now() - startTime,
        contextQueryLength: query.length,
        ...details,
      });
    };
    try {
      const result = await core.http.post<NlToEsqlResponse>(NL_TO_ESQL_ROUTE, {
        body: JSON.stringify({ nlInstruction: trimmed, currentQuery: query }),
        signal: abortController.signal,
      });
      if (abortController.signal.aborted) {
        trackOutcome(VisorNlOutcome.ABORTED);
        return;
      }
      const { content, status, pipeline } = result;
      const resultDetails = { status, attempts: pipeline?.attempts };
      if (!content) {
        trackOutcome(VisorNlOutcome.EMPTY, resultDetails);
        return;
      }
      trackNlResult(trimmed.length, query.length, startTime, true, undefined, content.length);
      trackOutcome(
        content.trim() === query.trim() ? VisorNlOutcome.UNCHANGED : VisorNlOutcome.APPLIED,
        resultDetails
      );
      if (onNlResult) {
        // The prompt stays until the generated query is kept
        onNlResult(content, { onAccept: () => setNlValue(''), onReject: onNlReject });
      } else {
        appliedContent = true;
        onUpdateAndSubmitQuery(content);
      }
    } catch (error) {
      if (abortController.signal.aborted) {
        trackOutcome(VisorNlOutcome.ABORTED);
        return;
      }
      reportEsqlError(error, { errorType: 'NlToEsql' });
      const errorCode = String(
        (error as { body?: { statusCode?: number } })?.body?.statusCode ?? ''
      );
      trackNlResult(trimmed.length, query.length, startTime, false, errorCode || undefined);
      const requestErrorDetails = getRequestErrorDetails(error);
      trackOutcome(
        requestErrorDetails.httpStatus === undefined
          ? VisorNlOutcome.NETWORK_ERROR
          : VisorNlOutcome.FAILED,
        requestErrorDetails
      );
      const message = (error as { body?: { message?: string } })?.body?.message ?? nlErrorMessage;
      core.notifications.toasts.addDanger({ title: message });
    } finally {
      if (abortControllerRef.current === abortController) {
        abortControllerRef.current = null;
        if (appliedContent) {
          setNlValue('');
        }
        setIsNlLoading(false);
      }
    }
  }, [
    nlValue,
    isNlLoading,
    query,
    core.http,
    core.notifications.toasts,
    onNlResult,
    onNlReject,
    onUpdateAndSubmitQuery,
    trackNlResult,
    telemetryService,
  ]);

  return { nlValue, setNlValue, isNlLoading, hasConnector, onNlSubmit, onStopGeneration };
};
