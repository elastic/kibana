/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaResponseFactory, Logger } from '@kbn/core/server';
import { i18n } from '@kbn/i18n';
import { ExternalResumeError } from '../../external_resume/external_resume_error';
import {
  renderExternalResumeErrorPage,
  renderExternalResumeSuccessPage,
} from '../../external_resume/render_external_resume_page';
import { AVAILABILITY, OAS_TAG } from '../utils/route_constants';

export const EXTERNAL_RESUME_SECURITY = {
  authc: {
    enabled: false,
    reason: 'External resume uses a short-lived resume token instead of a Kibana session.',
  },
  authz: {
    enabled: false,
    reason: 'External resume authorizes by matching the resume token hash to the step execution.',
  },
} as const;

export const EXTERNAL_RESUME_ROUTE_OPTIONS = {
  tags: [OAS_TAG],
  availability: AVAILABILITY,
} as const;

export const EXTERNAL_RESUME_POST_ROUTE_OPTIONS = {
  ...EXTERNAL_RESUME_ROUTE_OPTIONS,
  xsrfRequired: false,
} as const;

export const EXTERNAL_RESUME_UNEXPECTED_ERROR_MESSAGE = i18n.translate(
  'workflows.externalResume.unexpectedError',
  {
    defaultMessage:
      'Unable to submit response. Please try again or request a new link from the workflow owner.',
  }
);

const EXTERNAL_RESUME_INVALID_LINK_MESSAGE = i18n.translate(
  'workflows.externalResume.invalidLink',
  {
    defaultMessage:
      'This workflow response link is no longer valid. Request a new link from the workflow owner.',
  }
);

export const EXTERNAL_RESUME_HTML_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  // Core replaces this header with its default. The page templates also set a referrer meta tag.
  'referrer-policy': 'no-referrer',
  // The pages are static text: block scripts and forms.
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'",
} as const;

function htmlOk(response: KibanaResponseFactory, body: string) {
  return response.ok({
    body,
    headers: EXTERNAL_RESUME_HTML_HEADERS,
  });
}

interface ExternalResumeErrorOptions {
  /**
   * The status of a hidden reason, the same as a wrong token. The default is 401. A route of the
   * page app uses 404: Kibana answers a 401 there with a login redirect.
   */
  missStatusCode?: number;
}

/** The status and message the visitor sees. A hidden reason gets the same status as a wrong token. */
export function getExternalResumeErrorResponse(
  error: ExternalResumeError,
  logger?: Logger,
  { missStatusCode = 401 }: ExternalResumeErrorOptions = {}
): { statusCode: number; message: string } {
  logger?.debug(() => `External resume failed: ${error.message}`);
  return error.expose
    ? { statusCode: error.statusCode, message: error.message }
    : { statusCode: missStatusCode, message: EXTERNAL_RESUME_INVALID_LINK_MESSAGE };
}

export function handleExternalResumeError(
  response: KibanaResponseFactory,
  error: unknown,
  logger?: Logger,
  options?: ExternalResumeErrorOptions
) {
  if (error instanceof ExternalResumeError) {
    const { statusCode, message } = getExternalResumeErrorResponse(error, logger, options);
    return htmlError(response, statusCode, message);
  }

  logger?.debug(
    () => `External resume failed: ${error instanceof Error ? error.message : String(error)}`
  );

  return htmlError(response, 400, EXTERNAL_RESUME_UNEXPECTED_ERROR_MESSAGE);
}

function htmlError(response: KibanaResponseFactory, statusCode: number, message: string) {
  return response.custom({
    statusCode,
    bypassErrorFormat: true,
    body: renderExternalResumeErrorPage(message),
    headers: EXTERNAL_RESUME_HTML_HEADERS,
  });
}

export function htmlSuccess(response: KibanaResponseFactory) {
  return htmlOk(response, renderExternalResumeSuccessPage());
}
