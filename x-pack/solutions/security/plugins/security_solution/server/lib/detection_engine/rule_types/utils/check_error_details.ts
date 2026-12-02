/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { KQLSyntaxError } from '@kbn/es-query';
import { isMaximumResponseSizeExceededError } from '@kbn/es-errors';
import type { KbnSearchError } from '@kbn/data-plugin/server/search/report_search_error';

const USER_ERRORS_EXCEPTIONS = [
  'index_not_found_exception',
  'status_exception',
  'verification_exception',
  'parsing_exception',
  'x_content_parse_exception',
  'number_format_exception',
  // Raised when the rule owner's credentials are not authorized for the search, e.g. a missing
  // `read` index privilege or a cross-project search linked project that rejects the request.
  'security_exception',
];

// A rule run that exceeds its timeout is almost always caused by the rule's own workload (an
// expensive query, a large time range, a cluster too small for the rule schedule), which the rule
// owner can fix and Kibana cannot. These messages identify an Elasticsearch request from the rule
// executor that did not complete before the rule timed out, so they are classified as user errors.
const TIMEOUT_REASON_SUBSTRINGS = [
  // Thrown by the Alerting Framework's scoped cluster client wrappers when Task Manager cancels the run
  'ES|QL search has been aborted due to cancelled execution',
  'EQL search has been aborted due to cancelled execution',
  'Search has been aborted due to cancelled execution',
  // Thrown by esql/esql_request.ts when it notices the cancellation between two poll requests
  'Rule execution cancelled due to timeout',
  // ES client TimeoutError. Matched bare because the rule type wrapper logs it without a prefix,
  // and a run is only a user error when every logged error is.
  'Request timed out',
];

// illegal_argument_exception and query_shard_exception are too broad to classify as user
// errors globally (ES itself can produce them from framework-generated queries). These reason
// substrings identify cases that ES only produces when evaluating user-supplied query text
// against the target field mapping, and they arrive wrapped in different exception types
// depending on the search path (an illegal_argument_exception caused_by on a shard failure, or
// a query_shard_exception root cause of a search_phase_execution_exception), so they are
// matched regardless of the wrapper. When adding a new substring, verify that
// framework-generated queries cannot emit it before landing.
const USER_ERROR_REASON_SUBSTRINGS = [
  'is not an IP string literal',
  'Can only use prefix queries on keyword, text and wildcard fields',
  // number_format_exception reason, which can arrive without the exception type.
  'is neither a decimal digit number, decimal point, nor "e" notation exponential mark',
  // Elasticsearch before 9.7 rejects wildcard queries on a key of a flattened field. Remove this
  // entry once 9.7 is the minimum Elasticsearch version supported for rule searches.
  '[wildcard] queries are not currently supported on keyed [flattened] fields',
  ...TIMEOUT_REASON_SUBSTRINGS,
];

// Fielddata errors can also be emitted for framework-generated aggregations and sorts, so they
// are only classified as user errors when accompanied by illegal_argument_exception, which is
// how the known user-driven variants have been observed to arrive in shard failures.
const isFielddataUserError = (errorString: string): boolean =>
  errorString.includes('illegal_argument_exception') &&
  errorString.includes('Fielddata is disabled on');

const isUserErrorReason = (errorString: string): boolean =>
  USER_ERROR_REASON_SUBSTRINGS.some((reason) => errorString.includes(reason)) ||
  isFielddataUserError(errorString);

export interface CheckErrorDetailsOptions {
  /**
   * Whether the rule runs with an API key the user supplied rather than one Kibana provisioned.
   * Kibana rotates the keys it creates, so an authentication failure on one of those is a
   * framework error, while a user-created key expires or is invalidated outside Kibana's control
   * and only the rule owner can fix it.
   */
  apiKeyCreatedByUser?: boolean | null;
}

interface EsErrorCause {
  type?: unknown;
  reason?: unknown;
}

interface EsErrorBody extends EsErrorCause {
  root_cause?: EsErrorCause[];
}

interface SearchErrorWithBody {
  errBody: { error: EsErrorBody };
}

/**
 * Narrows to the `KbnSearchError` shape carrying an Elasticsearch error body.
 */
const isSearchErrorWithBody = (error: unknown): error is SearchErrorWithBody =>
  (error as SearchErrorWithBody)?.errBody?.error != null;

// Reason Elasticsearch returns with a 401 security_exception when the credentials on the request
// are rejected, e.g. the rule's API key has expired or was invalidated.
const AUTHENTICATION_FAILURE_REASON = 'unable to authenticate';

// How the failure reads in an error message, as a type and reason pair rather than two words found
// anywhere, so a reason that merely quotes them, e.g. an unknown column name in an ES|QL
// verification_exception, is not taken for an authentication failure. The Elasticsearch client
// renders each cause of a response error as `<type>: <reason>`, in the message head and in its
// "Root causes" lines, and KbnServerError keeps that message. createErrorsFromShard renders a shard
// failure as `reason: "<reason>" type: "<type>"`, or `caused by reason: ... caused by type: ...`.
const AUTHENTICATION_FAILURE_MESSAGE_PATTERNS = [
  new RegExp(`security_exception: ${AUTHENTICATION_FAILURE_REASON}`),
  new RegExp(
    `reason: "${AUTHENTICATION_FAILURE_REASON}[^"]*" (?:caused by )?type: "security_exception"`
  ),
];

const isAuthenticationFailureMessage = (message: string): boolean =>
  AUTHENTICATION_FAILURE_MESSAGE_PATTERNS.some((pattern) => pattern.test(message));

const isAuthenticationFailureCause = ({ type, reason }: EsErrorCause): boolean =>
  type === 'security_exception' &&
  typeof reason === 'string' &&
  reason.includes(AUTHENTICATION_FAILURE_REASON);

/**
 * Returns true when Elasticsearch rejected the credentials on the request, as opposed to a
 * security_exception for an action the authenticated user is not authorized to perform. A
 * structured body is checked at its top level and in each root cause, so the failure is still
 * found when another exception type, e.g. search_phase_execution_exception, wraps it.
 */
export const isAuthenticationFailure = (error: unknown): boolean => {
  if (isSearchErrorWithBody(error)) {
    const esError = error.errBody.error;
    return [esError, ...(esError.root_cause ?? [])].some(isAuthenticationFailureCause);
  }
  if (error instanceof Error) {
    return isAuthenticationFailureMessage(error.message);
  }
  return typeof error === 'string' && isAuthenticationFailureMessage(error);
};

/**
 *
 * @param error
 * @returns
 */
export const isMlJobMissingError = (error: unknown): boolean => {
  /*
  This is the logic I pulled directly from the ML rule type.
  I am also checking length here because the message returned
  from ES for a missing ML job is seemingly always <job name> missing.
  So to ensure we are not checking "missing" as a user error for other
  possible error messages, I added this check.
  */
  return typeof error === 'string' && error.endsWith('missing') && error.split(' ').length === 2;
};

/**
 * if error can be qualified as user error(configurational), returns isUserError: true
 * user errors are excluded from SLO dashboards
 */
export const checkErrorDetails = (
  error: unknown,
  options?: CheckErrorDetailsOptions
): { isUserError: boolean } => {
  // Thrown in Kibana while the rule query is parsed, before any search runs.
  if (error instanceof KQLSyntaxError) {
    return { isUserError: true };
  }

  // The response size depends on the rule's query and the data it matches.
  if (isMaximumResponseSizeExceededError(error)) {
    return { isUserError: true };
  }

  // An expired or invalidated API key fails every run with this error, so it is classified by
  // who owns the key rather than by the generic security_exception entry below. Only a key the
  // user supplied is the owner's to fix; a failure on a Kibana-provisioned key is Kibana's.
  if (isAuthenticationFailure(error)) {
    return { isUserError: options?.apiKeyCreatedByUser === true };
  }

  const errorType = (error as KbnSearchError)?.errBody?.error?.type;
  if (USER_ERRORS_EXCEPTIONS.includes(errorType)) {
    return { isUserError: true };
  }

  if (
    (error instanceof Error &&
      typeof error.message === 'string' &&
      (error.message as string).endsWith('missing')) ||
    isMlJobMissingError(error)
  ) {
    return { isUserError: true };
  }

  const isUserError =
    (error instanceof Error &&
      USER_ERRORS_EXCEPTIONS.some((exception) => error.message.includes(exception))) ||
    (typeof error === 'string' &&
      USER_ERRORS_EXCEPTIONS.some((exception) => error.includes(exception))) ||
    (error instanceof Error && isUserErrorReason(error.message)) ||
    (typeof error === 'string' && isUserErrorReason(error));

  return { isUserError };
};
