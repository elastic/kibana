/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { request as httpRequest } from 'node:http';
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https';
import type { Logger } from '@kbn/logging';
import { SslConfig, sslSchema } from '@kbn/server-http-tools';
import { CLIENT_CLOSED_REQUEST_STATUS, StatusError } from '../streams/errors/status_error';
import { combineAbortSignals } from './combine_abort_signals';

/** The file paths under `xpack.streams.distributor.ssl`, shared by every Streams backend client. */
export interface ServiceSslConfig {
  certificate?: string;
  key?: string;
  certificateAuthorities?: string;
}

interface ServiceResponseHeaders {
  get: (name: string) => string | null;
}

export type ServiceFetch = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal: AbortSignal;
  }
) => Promise<{
  ok: boolean;
  status: number;
  headers?: ServiceResponseHeaders;
  text: () => Promise<string>;
}>;

export interface ServiceResponse {
  ok: boolean;
  status: number;
  text: string;
  header: (name: string) => string | undefined;
}

export type ServiceRequest = (params: {
  path: string;
  method: string;
  body?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}) => Promise<ServiceResponse>;

const REQUEST_TIMEOUT_MS = 30_000;

const createServiceTls = (ssl: ServiceSslConfig): { agent?: HttpsAgent; certificate?: string } => {
  if (!ssl.certificate && !ssl.key && !ssl.certificateAuthorities) {
    return {};
  }

  const tlsConfig = new SslConfig(
    sslSchema.validate({
      enabled: Boolean(ssl.certificate && ssl.key),
      certificate: ssl.certificate,
      key: ssl.key,
      certificateAuthorities: ssl.certificateAuthorities,
    })
  );

  // A dedicated Agent is required. TLS fields on https.request() are ignored
  // when Node uses https.globalAgent, which Kibana/ES customize.
  const agent = new HttpsAgent({
    cert: tlsConfig.certificate,
    key: tlsConfig.key,
    ca: tlsConfig.certificateAuthorities,
    rejectUnauthorized: true,
    allowPartialTrustChain: true,
  });

  // The PEM the agent presents, returned for a caller that derives its identity from it (the
  // distributor client reads the target id from it).
  return { agent, certificate: tlsConfig.certificate };
};

const nodeHttpFetch = (agent: HttpsAgent | undefined): ServiceFetch => {
  return async (url, init) => {
    const parsed = new URL(url);
    const requestFn = parsed.protocol === 'http:' ? httpRequest : httpsRequest;

    return await new Promise((resolve, reject) => {
      const req = requestFn(
        {
          protocol: parsed.protocol,
          hostname: parsed.hostname,
          port: parsed.port,
          path: `${parsed.pathname}${parsed.search}`,
          method: init.method,
          headers: {
            ...init.headers,
            ...(init.body !== undefined
              ? { 'content-length': String(Buffer.byteLength(init.body)) }
              : {}),
          },
          signal: init.signal,
          ...(parsed.protocol === 'https:'
            ? {
                agent,
                servername: parsed.hostname,
              }
            : {}),
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => {
            chunks.push(chunk);
          });
          res.on('error', reject);
          res.on('end', () => {
            const status = res.statusCode ?? 0;
            const text = Buffer.concat(chunks).toString('utf8');
            resolve({
              ok: status >= 200 && status < 300,
              status,
              headers: {
                get: (name) => {
                  const value = res.headers[name.toLowerCase()];
                  return Array.isArray(value) ? value.join(', ') : (value ?? null);
                },
              },
              text: async () => text,
            });
          });
        }
      );

      req.on('error', reject);
      if (init.body !== undefined) {
        req.write(init.body);
      }
      req.end();
    });
  };
};

/** Include `error.cause` when Node nests the OpenSSL reason under the request error. */
const formatNetworkError = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return String(error);
  }

  const causeMessage = error.cause instanceof Error ? error.cause.message : undefined;
  return causeMessage ? `${error.message}: ${causeMessage}` : error.message;
};

const statusErrorFromFetchFailure = ({
  serviceName,
  baseUrl,
  error,
  ssl,
  timedOut,
}: {
  serviceName: string;
  baseUrl: string;
  error: unknown;
  ssl: ServiceSslConfig;
  timedOut: boolean;
}): StatusError => {
  if (timedOut) {
    return new StatusError(
      `Failed to reach ${serviceName} at ${baseUrl}: no response within ${
        REQUEST_TIMEOUT_MS / 1000
      } seconds.`,
      502
    );
  }

  const detail = formatNetworkError(error);
  const missingCaHint =
    !ssl.certificateAuthorities &&
    /unable to verify the first certificate|unable to get (local )?issuer certificate/i.test(detail)
      ? ` Set xpack.streams.distributor.ssl.certificateAuthorities to the ${serviceName} CA.`
      : '';

  return new StatusError(
    `Failed to reach ${serviceName} at ${baseUrl}: ${detail}.${missingCaHint}`,
    502
  );
};

/**
 * The mTLS transport a Streams backend client calls its service with: one request function with
 * a timeout, and the client certificate it presents. A failed or timed out request is a 502. A
 * request its caller cancelled is a 499, so that nothing reports it as a failure of the service.
 */
export const createServiceTransport = ({
  serviceName,
  baseUrl,
  ssl,
  logger,
  fetchImpl,
}: {
  /** The name operators know the service by, used in logs and error messages. */
  serviceName: string;
  baseUrl: string;
  ssl: ServiceSslConfig;
  logger: Logger;
  fetchImpl?: ServiceFetch;
}): { request: ServiceRequest; certificate?: string } => {
  const { agent, certificate } = createServiceTls(ssl);

  if (baseUrl.startsWith('https:') && !ssl.certificateAuthorities) {
    logger.warn(
      `${serviceName} URL is HTTPS but xpack.streams.distributor.ssl.certificateAuthorities is not set; TLS verification will fail against a local CA.`
    );
  }

  const requestWithTls = fetchImpl ?? nodeHttpFetch(agent);

  const request: ServiceRequest = async ({ path, method, body, headers = {}, signal }) => {
    const timeoutController = new AbortController();
    const timeout = setTimeout(() => timeoutController.abort(), REQUEST_TIMEOUT_MS);
    const requestSignal = combineAbortSignals([timeoutController.signal, signal]);

    try {
      const response = await requestWithTls(`${baseUrl}${path}`, {
        method,
        headers: body !== undefined ? { 'content-type': 'application/json', ...headers } : headers,
        body,
        signal: requestSignal.signal,
      });

      return {
        ok: response.ok,
        status: response.status,
        text: await response.text(),
        header: (name) => response.headers?.get(name) ?? undefined,
      };
    } catch (error) {
      if (signal?.aborted) {
        throw new StatusError(
          `The request to ${serviceName} was cancelled by its caller.`,
          CLIENT_CLOSED_REQUEST_STATUS
        );
      }
      throw statusErrorFromFetchFailure({
        serviceName,
        baseUrl,
        error,
        ssl,
        timedOut: timeoutController.signal.aborted,
      });
    } finally {
      clearTimeout(timeout);
      requestSignal.dispose();
    }
  };

  return { request, certificate };
};
