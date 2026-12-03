/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Returns the error for a redirect from EARS. Requests to EARS carry tokens in the body and never
 * follow redirects, so the operator has to configure a base URL that does not redirect.
 */
export const getEarsRedirectError = (status: number): Error | undefined =>
  status >= 300 && status < 400
    ? new Error(
        `Auth redirect service returned a redirect (HTTP ${status}). Set xpack.actions.auth.ears.url to an EARS base URL that serves its endpoints without redirecting.`
      )
    : undefined;
