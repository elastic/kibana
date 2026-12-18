/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import numeral from '@elastic/numeral';
import type { IHttpFetchError } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';

export const IMPORT_MAX_PAYLOAD_SETTING = 'workflowsManagement.import.maxPayloadBytes';

const PAYLOAD_TOO_LARGE_STATUS = 413;
const BAD_GATEWAY_STATUS = 502;

export interface ImportPayloadTooLarge {
  /** Size of the uncompressed request body, which is not the size of the file picked. */
  requestBytes: number;
  /** Only set when the configured import limit is known to have been exceeded. */
  limitBytes?: number;
}

const formatBytes = (bytes: number): string => numeral(bytes).format('0.0 b');

export interface ImportPayloadTooLargeMessageOptions {
  /** There is no kibana.yml to edit on serverless, so the setting is not suggested there. */
  isServerless?: boolean;
}

export const getImportPayloadTooLargeMessage = (
  { requestBytes, limitBytes }: ImportPayloadTooLarge,
  { isServerless }: ImportPayloadTooLargeMessageOptions = {}
): string => {
  const requestSize = formatBytes(requestBytes);
  const summary =
    limitBytes === undefined
      ? i18n.translate('workflows.importFlyout.payloadTooLargeUnknownLimit', {
          defaultMessage:
            'The workflows in this file add up to {requestSize} uncompressed, over the size limit for a single import request.',
          values: { requestSize },
        })
      : i18n.translate('workflows.importFlyout.payloadTooLarge', {
          defaultMessage:
            'The workflows in this file add up to {requestSize} uncompressed, over the {limitSize} limit for a single import request.',
          values: { requestSize, limitSize: formatBytes(limitBytes) },
        });
  const advice = isServerless
    ? i18n.translate('workflows.importFlyout.payloadTooLargeServerlessAdvice', {
        defaultMessage: 'Import fewer workflows at a time.',
      })
    : i18n.translate('workflows.importFlyout.payloadTooLargeAdvice', {
        defaultMessage:
          'Import fewer workflows at a time, or ask an administrator to raise {setting} in kibana.yml.',
        values: { setting: IMPORT_MAX_PAYLOAD_SETTING },
      });
  return `${summary} ${advice}`;
};

export class ImportPayloadTooLargeError extends Error {
  constructor(details: ImportPayloadTooLarge, options?: ImportPayloadTooLargeMessageOptions) {
    super(getImportPayloadTooLargeMessage(details, options));
    this.name = 'ImportPayloadTooLargeError';
  }
}

const getStatus = (error: unknown): number | undefined => {
  if (!(error instanceof Error)) {
    return undefined;
  }
  const { response, body } = error as Partial<IHttpFetchError<{ statusCode?: number }>>;
  return response?.status ?? body?.statusCode;
};

/**
 * Returns the size details when a failed import request was rejected for exceeding a request size
 * limit, `undefined` otherwise. A 413 is conclusive, but the limit is only reported when the body
 * is over the configured one, since a reverse proxy may enforce its own. Proxies also report the
 * connection closing early as 502, so that status only counts when the body is over the configured
 * limit. Without a configured limit a 502 cannot be told apart from an unrelated failure.
 */
export const getPayloadTooLarge = (
  error: unknown,
  workflows: Array<{ id: string; yaml: string }>,
  configuredLimitBytes: number | undefined
): ImportPayloadTooLarge | undefined => {
  const status = getStatus(error);
  if (status !== PAYLOAD_TOO_LARGE_STATUS && status !== BAD_GATEWAY_STATUS) {
    return undefined;
  }
  const requestBytes = new TextEncoder().encode(JSON.stringify({ workflows })).byteLength;
  const exceedsConfiguredLimit =
    configuredLimitBytes !== undefined && requestBytes > configuredLimitBytes;
  if (exceedsConfiguredLimit) {
    return { requestBytes, limitBytes: configuredLimitBytes };
  }
  return status === PAYLOAD_TOO_LARGE_STATUS ? { requestBytes } : undefined;
};
