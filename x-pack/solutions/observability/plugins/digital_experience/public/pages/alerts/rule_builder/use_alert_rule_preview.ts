/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useState } from 'react';
import { i18n } from '@kbn/i18n';
import type {
  AlertRulePreviewResponse,
  CreateAlertRuleInput,
} from '../../../../common/types/alerts';
import { useApiClient } from '../../../hooks/use_api_client';

const PREVIEW_DEBOUNCE_MS = 350;

export interface AlertRulePreview {
  preview: AlertRulePreviewResponse | null;
  isLoading: boolean;
  error: string | null;
  refresh: () => void;
}

/**
 * Evaluates `input` over recent telemetry, debounced. A preview is kept across threshold and
 * grouping changes but not shown for another `measure`, whose values the current formatter would
 * misread (e.g. a session count as a rate).
 */
export const useAlertRulePreview = (
  input: CreateAlertRuleInput | null,
  measure: string
): AlertRulePreview => {
  const apiClient = useApiClient();
  const [lastPreview, setLastPreview] = useState<{
    measure: string;
    response: AlertRulePreviewResponse;
  } | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!input) {
      setIsLoading(false);
      return;
    }
    const controller = new AbortController();
    // Loading through the debounce too, so a new measure shows as evaluating rather than empty.
    setIsLoading(true);
    const timer = window.setTimeout(() => {
      apiClient
        .fetch('POST /internal/digital_experience/alerts/preview', {
          params: { body: input },
          signal: controller.signal,
        })
        .then((response) => {
          if (!controller.signal.aborted) {
            setLastPreview({ measure, response });
            setError(null);
          }
        })
        .catch((fetchError: unknown) => {
          if (!controller.signal.aborted) {
            setError(
              fetchError instanceof Error
                ? fetchError.message
                : i18n.translate('xpack.digitalExperience.alerts.preview.errorFallback', {
                    defaultMessage: 'Could not preview recent values.',
                  })
            );
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setIsLoading(false);
          }
        });
    }, PREVIEW_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [apiClient, input, measure, tick]);

  const refresh = useCallback(() => setTick((current) => current + 1), []);

  return {
    preview: lastPreview?.measure === measure ? lastPreview.response : null,
    isLoading,
    error,
    refresh,
  };
};
