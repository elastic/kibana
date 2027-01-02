/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useRef, useState } from 'react';
import { NL_TO_ESQL_ROUTE } from '@kbn/esql-types';
import type { NlToEsqlErrorAttributes, NlToEsqlResponse } from '@kbn/esql-types';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { reportEsqlError } from '../report_error';
import { nlErrorMessage } from './visor_i18n';
import type { ESQLEditorDeps, VisorNlResultHandler } from '../types';
import { VisorNlOutcome } from '../telemetry/telemetry_service';
import type { ESQLEditorTelemetryService } from '../telemetry/telemetry_service';

/** What a submission reports besides the fields every submission has. */
type SubmissionDetails = Omit<
  Parameters<ESQLEditorTelemetryService['trackVisorNlSubmitted']>[0],
  'nlLength' | 'contextQueryLength' | 'outcome' | 'durationMs'
>;

/**
 * Reads a failed request: its HTTP status (absent for network errors), the server's error code and
 * its message. The status comes from the response first, so a proxy error without a JSON body has one.
 */
const readRequestError = (
  error: unknown
): Pick<SubmissionDetails, 'errorCode' | 'serverCode'> & { message?: string } => {
  const { response, body } = (error ?? {}) as {
    response?: { status?: number };
    body?: { statusCode?: number; message?: string; attributes?: Partial<NlToEsqlErrorAttributes> };
  };
  const status = response?.status ?? body?.statusCode;
  return {
    errorCode: status === undefined ? undefined : String(status),
    serverCode: body?.attributes?.code,
    message: body?.message,
  };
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

  const [nlValue, setNlValue] = useState('');
  const [isNlLoading, setIsNlLoading] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);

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
        content.trim() === query.trim() ? VisorNlOutcome.UNCHANGED : VisorNlOutcome.GENERATED,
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
      const { message, ...errorDetails } = readRequestError(error);
      trackSubmission(
        errorDetails.errorCode === undefined ? VisorNlOutcome.NETWORK_ERROR : VisorNlOutcome.FAILED,
        errorDetails
      );
      core.notifications.toasts.addDanger({ title: message ?? nlErrorMessage });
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

  return { nlValue, setNlValue, isNlLoading, onNlSubmit, onStopGeneration };
};
