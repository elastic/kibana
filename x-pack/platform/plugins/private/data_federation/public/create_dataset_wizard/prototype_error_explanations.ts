/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * PROTOTYPE ONLY. Canned "AI explanations" for the error prompts, standing in for the ES|QL error
 * explanation Discover requests from an AI connector. Delete together with
 * `prototype_error_ai_help.tsx` and `errorAiHelpStrings` to remove the prototype.
 */

import { errorAiHelpStrings } from './create_dataset_wizard_i18n';
import type { EsErrorDetails } from './es_error_details';
import type { SimulatedErrorId } from './prototype_error_states';

export interface PrototypeErrorExplanation {
  summary: string;
  suggestions: string[];
}

const SIMULATED_EXPLANATIONS: Record<SimulatedErrorId, PrototypeErrorExplanation> = {
  no_data: {
    summary: errorAiHelpStrings.noDataSummary,
    suggestions: errorAiHelpStrings.noDataSuggestions,
  },
  access_denied: {
    summary: errorAiHelpStrings.accessDeniedSummary,
    suggestions: errorAiHelpStrings.accessDeniedSuggestions,
  },
  unreachable: {
    summary: errorAiHelpStrings.unreachableSummary,
    suggestions: errorAiHelpStrings.unreachableSuggestions,
  },
  parse_error: {
    summary: errorAiHelpStrings.parseErrorSummary,
    suggestions: errorAiHelpStrings.parseErrorSuggestions,
  },
  unknown: {
    summary: errorAiHelpStrings.unknownSummary,
    suggestions: errorAiHelpStrings.unknownSuggestions,
  },
};

const MAX_REASON_LENGTH = 200;

/** The first line of the reason, shortened so it reads inline in a sentence. */
const getShortReason = (reason: string): string => {
  const [firstLine] = reason.trim().split('\n');
  return firstLine.length > MAX_REASON_LENGTH
    ? `${firstLine.slice(0, MAX_REASON_LENGTH)}…`
    : firstLine;
};

/**
 * The canned explanation of a simulated error, or a generic one built from the type and reason of
 * the Elasticsearch error when there is no simulated scenario (a real, thrown error).
 */
export const getPrototypeErrorExplanation = ({
  errorId,
  esError,
}: {
  errorId?: SimulatedErrorId;
  esError: EsErrorDetails;
}): PrototypeErrorExplanation => {
  if (errorId) {
    return SIMULATED_EXPLANATIONS[errorId];
  }
  return {
    summary: errorAiHelpStrings.genericSummary(
      esError.type ?? errorAiHelpStrings.genericErrorType,
      getShortReason(esError.reason)
    ),
    suggestions: errorAiHelpStrings.genericSuggestions,
  };
};
