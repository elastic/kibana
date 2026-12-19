/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AxiosRequestConfig } from 'axios';
import type { Logger } from '@kbn/core/server';
import type { ActionsConfigurationUtilities } from '../actions_config';
import { recordConnectorRedirect } from './connector_metrics';
import { isSameOriginRedirect, removeCrossOriginUnsafeHeaders } from './redirect_headers';
import { AllowlistDeniedError } from './single_file_connectors/connector_network_errors';

// The headers follow-redirects itself removes on a redirect to another host.
const FOLLOW_REDIRECTS_CREDENTIAL_HEADER = /^(?:authorization|proxy-authorization|cookie)$/i;

interface RedirectOptions {
  hostname?: unknown;
  href?: unknown;
  headers?: Record<string, unknown>;
}

interface RedirectResponseDetails {
  statusCode?: number;
}

interface RedirectRequestDetails {
  url?: string;
  headers?: Record<string, unknown>;
}

/**
 * Returns the follow-redirects hook used by connector HTTP requests: it rejects redirects to hosts
 * outside xpack.actions.allowedHosts and drops all but a few safe headers on cross-origin redirects.
 * Headers named in `secretHeaderNames` are always dropped on cross-origin redirects.
 */
export const getBeforeRedirectFn = (
  configurationUtilities: ActionsConfigurationUtilities,
  logger: Logger,
  connectorType?: string,
  secretHeaderNames: readonly string[] = []
): NonNullable<AxiosRequestConfig['beforeRedirect']> => {
  return (
    options: RedirectOptions,
    responseDetails?: RedirectResponseDetails,
    requestDetails?: RedirectRequestDetails
  ) => {
    const { hostname, href, headers } = options;
    if (hostname == null) {
      throw new Error('redirect hostname not provided by axios');
    }

    if (typeof hostname !== 'string') {
      throw new Error('redirect hostname provided by axios was not a string');
    }

    try {
      configurationUtilities.ensureHostnameAllowed(hostname);
    } catch (err) {
      // Typed so a refused redirect is classified as a denied egress, as a refused request is.
      throw new AllowlistDeniedError(err instanceof Error ? err.message : String(err), {
        cause: err,
      });
    }

    const crossOrigin = !isSameOriginRedirect(requestDetails?.url, href);
    // follow-redirects strips its credential headers before this hook runs on a cross-host hop,
    // so count those from the previous request's headers along with the ones removed here.
    // Headers it drops for a POST to GET rewrite are not counted.
    const currentHeaders = headers ?? {};
    const strippedCredentials = crossOrigin
      ? Object.keys(requestDetails?.headers ?? {}).filter(
          (name) => FOLLOW_REDIRECTS_CREDENTIAL_HEADER.test(name) && !(name in currentHeaders)
        )
      : [];
    const removedHere = crossOrigin
      ? removeCrossOriginUnsafeHeaders(currentHeaders, secretHeaderNames)
      : [];
    const removed = [...strippedCredentials, ...removedHere];

    recordConnectorRedirect({
      connectorType,
      statusCode: responseDetails?.statusCode ?? 0,
      crossOrigin,
      headersRemoved: removed.length > 0,
    });

    if (removed.length > 0) {
      logger.debug(
        `Removed headers [${removed.join(
          ', '
        )}] from a connector request redirected to another origin (${hostname})`
      );
    }
  };
};
