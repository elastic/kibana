/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { OsqueryPluginSetup } from '@kbn/osquery-plugin/server';
import { CustomHttpRequestError } from '../../../../utils/custom_http_request_error';
import type {
  CheckOsqueryResponseActionAuthz,
  CheckOsqueryResponseActionCapabilities,
} from './rule_response_actions_validators';

export const OSQUERY_UNAVAILABLE_ERROR_MESSAGE =
  'Osquery response actions cannot be authorized because the Osquery plugin is unavailable';

const rejectOsqueryUnavailable = async (): Promise<void> => {
  throw new CustomHttpRequestError(OSQUERY_UNAVAILABLE_ERROR_MESSAGE, 403);
};

export interface OsqueryResponseActionCheckers {
  /** Full check for added/changed osquery actions: resolves the reference and checks the SQL. */
  getAuthzChecker: (request: KibanaRequest) => CheckOsqueryResponseActionAuthz;
  /** Capability-only check for retained (unchanged) osquery actions. */
  getCapabilityChecker: (request: KibanaRequest) => CheckOsqueryResponseActionCapabilities;
}

/**
 * Builds the request-scoped osquery response action checkers used on every rule write path.
 *
 * Osquery is an optional dependency. When it is unavailable the checkers fail closed (403) instead
 * of skipping the check or crashing, so a rule carrying an osquery response action is never written
 * without its privileges being verified. Rules without osquery actions never call them.
 */
export const createOsqueryResponseActionCheckers = (
  osquery: OsqueryPluginSetup | undefined
): OsqueryResponseActionCheckers => ({
  getAuthzChecker: (request) =>
    osquery
      ? (actionParams) => osquery.checkResponseActionAuthz(request, actionParams)
      : rejectOsqueryUnavailable,
  getCapabilityChecker: (request) =>
    osquery
      ? (actionParams) => osquery.checkResponseActionCapabilities(request, actionParams)
      : rejectOsqueryUnavailable,
});
