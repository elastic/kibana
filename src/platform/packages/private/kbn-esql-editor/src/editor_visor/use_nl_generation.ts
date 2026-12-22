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

/** What a submission reports besides the fields every submission has. */
type SubmissionDetails = Omit<
  Parameters<ESQLEditorTelemetryService['trackVisorNlSubmitted']>[0],
  'nlLength' | 'contextQueryLength' | 'outcome' | 'durationMs'
>;

/**
 * Reads the HTTP status (absent for network errors) and the server's error code from a failed
 * request. The status comes from the response first, so a proxy error without a JSON body has one.
 */
const getRequestErrorDetails = (
  error: unknown
): Pick<SubmissionDetails, 'errorCode' | 'serverCode'> => {
  const { response, body } = (error ?? {}) as {
    response?: { status?: unknown };
    body?: { statusCode?: unknown; attributes?: { code?: unknown } };
  };
  const status = response?.status ?? body?.statusCode;
  const code = body?.attributes?.code;
  return {
    errorCode: typeof status === 'number' ? String(status) : undefined,
    serverCode: typeof code === 'string' ? code : undefined,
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
    let isTracked = false;
    // Reports what the user got, exactly once per submission.
    const trackSubmission = (outcome: VisorNlOutcome, details: SubmissionDetails = {}) => {
      if (isTracked) return;
      isTracked = true;
      telemetryService?.trackVisorNlSubmitted({
        nlLength: trimmed.length,
        contextQueryLength: query.length,
        outcome,
        durationMs: Date.now() - startTime,
        ...details,
      });
    };
    try {
      const result = await core.http.post<NlToEsqlResponse>(NL_TO_ESQL_ROUTE, {
        body: JSON.stringify({ nlInstruction: trimmed, currentQuery: query }),
        signal: abortController.signal,
      });
      if (abortController.signal.aborted) {
        trackSubmission(VisorNlOutcome.ABORTED);
        return;
      }
      const { content, status, pipeline } = result;
      const resultDetails = { status, attempts: pipeline?.attempts };
      if (!content) {
        trackSubmission(VisorNlOutcome.EMPTY, resultDetails);
        return;
      }
      trackSubmission(
        content.trim() === query.trim() ? VisorNlOutcome.UNCHANGED : VisorNlOutcome.APPLIED,
        { ...resultDetails, generatedQueryLength: content.length }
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
        trackSubmission(VisorNlOutcome.ABORTED);
        return;
      }
      reportEsqlError(error, { errorType: 'NlToEsql' });
      const errorDetails = getRequestErrorDetails(error);
      trackSubmission(
        errorDetails.errorCode === undefined ? VisorNlOutcome.NETWORK_ERROR : VisorNlOutcome.FAILED,
        errorDetails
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
    telemetryService,
  ]);

  return { nlValue, setNlValue, isNlLoading, hasConnector, onNlSubmit, onStopGeneration };
};
