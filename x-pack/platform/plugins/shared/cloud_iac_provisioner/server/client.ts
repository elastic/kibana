/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { context, propagation } from '@opentelemetry/api';
import { Agent, fetch as undiciFetch } from 'undici';

import { SslConfig, sslSchema } from '@kbn/server-http-tools';
import type { Logger } from '@kbn/logging';

import type { IacProvisionerRenderRequest, IacProvisionerRenderResponse } from '../common';
import type { CloudIacProvisionerTlsConfig } from './config';
import {
  IacProvisionerConfigError,
  IacProvisionerRequestError,
  IacProvisionerUnavailableError,
} from './errors';

const RENDER_ENDPOINT = '/api/v1/render';
const REQUEST_TIMEOUT_MS = 30_000;

export interface IacProvisionerClientOptions {
  url: string;
  tls?: CloudIacProvisionerTlsConfig;
  logger: Logger;
}

interface IacProvisionerErrorBody {
  code?: string;
  message?: string;
  errors?: Array<{ code?: string; message?: string }>;
}

interface IacProvisionerError {
  code: string;
  message: string;
}

/** Reads the error codes of a response body, in the single and the multi-error shape of the service. */
export const parseIacProvisionerErrors = (body: unknown): IacProvisionerError[] => {
  if (!body || typeof body !== 'object') {
    return [];
  }
  const { code, message, errors } = body as IacProvisionerErrorBody;
  if (Array.isArray(errors)) {
    return errors.map((error) => ({ code: error.code ?? 'unknown', message: error.message ?? '' }));
  }
  if (code || message) {
    return [{ code: code ?? 'unknown', message: message ?? '' }];
  }
  return [];
};

const isRenderResponse = (value: unknown): value is IacProvisionerRenderResponse => {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const { templateSha, render, blueprint } = value as Record<string, unknown>;
  return (
    typeof templateSha === 'string' &&
    typeof render === 'boolean' &&
    !!blueprint &&
    typeof blueprint === 'object' &&
    typeof (blueprint as { id?: unknown }).id === 'string' &&
    typeof (blueprint as { version?: unknown }).version === 'string'
  );
};

const describeNetworkError = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const cause = error.cause instanceof Error ? error.cause.message : undefined;
  return cause ? `${error.message}: ${cause}` : error.message;
};

/** The W3C trace context of the active span, or undefined when no span is active. */
const currentTraceparent = (): string | undefined => {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  return carrier.traceparent;
};

/** Reads the TLS files on every call, so a rotated certificate is picked up by the next request. */
const createDispatcher = (tls: CloudIacProvisionerTlsConfig | undefined): Agent => {
  const tlsConfig = new SslConfig(
    sslSchema.validate({
      enabled: Boolean(tls?.certificate && tls?.key),
      certificate: tls?.certificate,
      key: tls?.key,
      certificateAuthorities: tls?.ca,
    })
  );
  return new Agent({
    connect: {
      cert: tlsConfig.certificate,
      key: tlsConfig.key,
      ca: tlsConfig.certificateAuthorities,
      rejectUnauthorized: true,
      allowPartialTrustChain: true,
    },
  });
};

export class IacProvisionerClient {
  private readonly url: string;
  private readonly tls?: CloudIacProvisionerTlsConfig;
  private readonly logger: Logger;
  private readonly tlsPresence: Record<'certificate' | 'key' | 'ca', 'REDACTED' | undefined>;

  constructor({ url, tls, logger }: IacProvisionerClientOptions) {
    this.url = url;
    this.tls = tls;
    this.logger = logger;
    this.tlsPresence = {
      certificate: tls?.certificate ? 'REDACTED' : undefined,
      key: tls?.key ? 'REDACTED' : undefined,
      ca: tls?.ca ? 'REDACTED' : undefined,
    };
  }

  public async renderTemplate(
    request: IacProvisionerRenderRequest
  ): Promise<IacProvisionerRenderResponse> {
    this.logger.info(
      `Rendering template for provider ${request.provider}, workflow ${
        request.workflow
      }, integrations: ${JSON.stringify(request.integrations)}`
    );
    const rendered = await this.post(RENDER_ENDPOINT, request);
    if (!isRenderResponse(rendered)) {
      throw new IacProvisionerUnavailableError('provider returned an invalid render body');
    }
    const expiry = rendered.expiresAt ? `, artifact expires at ${rendered.expiresAt}` : '';
    this.logger.debug(
      `Render response: blueprint ${rendered.blueprint.id}@${rendered.blueprint.version}${expiry}`
    );
    return rendered;
  }

  private async post(endpoint: string, body: unknown): Promise<unknown> {
    const requestId = currentTraceparent();
    const requestIdSuffix = requestId ? ` [Request Id: ${requestId}]` : '';
    const url = `${this.url}${endpoint}`;
    const headers = {
      'Content-type': 'application/json',
      ...(requestId ? { 'X-Request-ID': requestId } : {}),
      'x-elastic-internal-origin': 'Kibana',
    };
    this.logger.debug(
      `Request config ${JSON.stringify({
        url,
        method: 'POST',
        headers,
        timeoutMs: REQUEST_TIMEOUT_MS,
        body,
        tls: { ...this.tlsPresence, rejectUnauthorized: true },
      })}`
    );

    let dispatcher: Agent;
    try {
      dispatcher = createDispatcher(this.tls);
    } catch (error) {
      throw new IacProvisionerConfigError(`invalid TLS configuration: ${error.message}`);
    }

    const startTime = Date.now();
    const abortController = new AbortController();
    const timeout = setTimeout(() => abortController.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await undiciFetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: abortController.signal,
        dispatcher,
      });
      const latencyMs = Date.now() - startTime;
      if (!response.ok) {
        throw await this.toError(response, latencyMs, requestIdSuffix);
      }
      const parsed: unknown = await response.json();
      this.logger.info(`${endpoint} succeeded in ${latencyMs}ms`);
      return parsed;
    } catch (error) {
      if (
        error instanceof IacProvisionerRequestError ||
        error instanceof IacProvisionerUnavailableError
      ) {
        throw error;
      }
      const latencyMs = Date.now() - startTime;
      const detail = describeNetworkError(error);
      this.logger.error(
        `No response from provider after ${latencyMs}ms (${detail})${requestIdSuffix}`
      );
      throw new IacProvisionerUnavailableError(`no response from provider (${detail})`);
    } finally {
      clearTimeout(timeout);
      await dispatcher.close().catch((error) => {
        this.logger.debug(`Closing the connection to the provider failed: ${error.message}`);
      });
    }
  }

  private async toError(
    response: { status: number; json: () => Promise<unknown> },
    latencyMs: number,
    requestIdSuffix: string
  ): Promise<Error> {
    const { status } = response;
    const errors = parseIacProvisionerErrors(await response.json().catch(() => undefined));
    const codes = errors.map(({ code }) => code);
    const details = errors.map(({ code, message }) => `${code}: ${message}`).join('; ');
    this.logger.error(
      `Request failed with status ${status} after ${latencyMs}ms, errors: [${details}]${requestIdSuffix}`
    );
    if (status >= 500) {
      return new IacProvisionerUnavailableError(`request failed with status ${status}`, status);
    }
    return new IacProvisionerRequestError(
      `request rejected with status ${status}${details ? `, ${details}` : ''}`,
      status,
      codes
    );
  }
}
