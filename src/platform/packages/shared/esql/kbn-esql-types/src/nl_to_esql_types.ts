/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Whether full NL to ES|QL generation returned a query, and whether its last validation passed. */
export type NlToEsqlResultStatus = 'valid' | 'invalid' | 'no_query';

/** The step an NL to ES|QL request was in when it ended. */
export type NlToEsqlStage = 'connector' | 'setup' | 'selection' | 'generation' | 'completion';

/** Stable code for how an NL to ES|QL or suggest-fix request ended, shared by responses, logs and telemetry. */
export type NlToEsqlCode =
  | 'ok'
  | 'validation_failed'
  | 'no_query'
  | 'no_ai_connector'
  | 'inference_unavailable'
  | 'source_not_determined'
  | 'source_not_found'
  | 'license_required'
  | 'es_forbidden'
  | 'es_error'
  | 'llm_error'
  | 'aborted'
  | 'internal';

/** Body of a successful response from the NL to ES|QL route. */
export interface NlToEsqlResponse {
  content?: string;
  /** Completion requests only. */
  replacesNext?: boolean;
  /** Full generation only. */
  status?: NlToEsqlResultStatus;
  /** Full generation only. */
  pipeline?: { attempts: number };
}

/** `attributes` of an error response from the NL to ES|QL and suggest-fix routes. */
export interface NlToEsqlErrorAttributes {
  code: NlToEsqlCode;
  stage?: NlToEsqlStage;
}
