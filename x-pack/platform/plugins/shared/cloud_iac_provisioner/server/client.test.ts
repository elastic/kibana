/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ROOT_CONTEXT, context, propagation, trace } from '@opentelemetry/api';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { fetch as undiciFetch, Agent } from 'undici';

import { SslConfig } from '@kbn/server-http-tools';
import { loggerMock } from '@kbn/logging-mocks';

import type { IacProvisionerRenderRequest } from '../common';
import { IacProvisionerClient, parseIacProvisionerErrors } from './client';
import type { CloudIacProvisionerTlsConfig } from './config';
import {
  IacProvisionerConfigError,
  IacProvisionerRequestError,
  IacProvisionerUnavailableError,
} from './errors';

jest.mock('undici', () => ({
  fetch: jest.fn(),
  Agent: jest.fn().mockImplementation((opts) => ({
    __agentOptions: opts,
    close: jest.fn().mockResolvedValue(undefined),
  })),
}));

jest.mock('@kbn/server-http-tools', () => ({
  ...jest.requireActual('@kbn/server-http-tools'),
  SslConfig: jest.fn().mockImplementation(({ certificate, key, certificateAuthorities }) => ({
    rejectUnauthorized: false,
    certificate,
    key,
    certificateAuthorities,
  })),
}));

const mockedFetch = jest.mocked(undiciFetch);
const mockedAgent = jest.mocked(Agent);
const mockedSslConfig = jest.mocked(SslConfig);

const URL = 'https://iac-provisioner.example';
const TLS: CloudIacProvisionerTlsConfig = {
  certificate: '/path/tls.crt',
  key: '/path/tls.key',
  ca: '/path/ca.crt',
};
const ARTIFACT_URL = 'https://s3.example/rendered/xyz?X-Amz-Signature=SECRET';

const RENDER_REQUEST: IacProvisionerRenderRequest = {
  provider: 'aws',
  workflow: 'workload_identity_federation',
  integrations: [
    {
      name: 'cloud_security_posture',
      version: '3.5.0',
      policyTemplates: [{ name: 'cspm', enabledInputs: ['cloudbeat/cis_aws'] }],
    },
  ],
};

const RENDER_RESPONSE = {
  artifactUrl: ARTIFACT_URL,
  expiresAt: '2026-07-28T12:00:00Z',
  templateSha: 'sha256:661cb7def1c7101f',
  render: true,
  blueprint: { id: 'aws/workload_identity_federation', version: '1.5.2' },
};

const jsonResponse = (status: number, body: unknown) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }) as any;

const sslConfigOf = (certificate: string, key: string) =>
  ({ rejectUnauthorized: false, certificate, key }) as unknown as SslConfig;

const agentThatFailsToClose = (opts: unknown) =>
  ({
    __agentOptions: opts,
    close: jest.fn().mockRejectedValue(new Error('socket hang up')),
  }) as unknown as Agent;

const createClient = (tls: CloudIacProvisionerTlsConfig | undefined) => {
  const logger = loggerMock.create();
  const client = new IacProvisionerClient({ url: URL, tls, logger });
  return { client, logger };
};

const loggedAt = (logger: ReturnType<typeof loggerMock.create>, level: 'debug' | 'error') =>
  logger[level].mock.calls.flat().map(String).join(' ');

describe('IacProvisionerClient', () => {
  beforeAll(() => {
    propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(context, 'active').mockReturnValue(ROOT_CONTEXT);
  });

  it('POSTs the render request with mTLS and returns the rendered artifact', async () => {
    const { client } = createClient(TLS);
    mockedFetch.mockResolvedValueOnce(jsonResponse(200, RENDER_RESPONSE));

    const result = await client.renderTemplate(RENDER_REQUEST);

    expect(result).toEqual(RENDER_RESPONSE);
    expect(mockedFetch).toHaveBeenCalledWith(
      `${URL}/api/v1/render`,
      expect.objectContaining({ method: 'POST', body: JSON.stringify(RENDER_REQUEST) })
    );
    expect(mockedAgent).toHaveBeenCalledWith({
      connect: expect.objectContaining({
        cert: '/path/tls.crt',
        key: '/path/tls.key',
        ca: '/path/ca.crt',
        rejectUnauthorized: true,
        allowPartialTrustChain: true,
      }),
    });
  });

  it('reads the TLS files and builds the agent on every request, and closes it after', async () => {
    const { client } = createClient(TLS);
    mockedFetch.mockResolvedValue(jsonResponse(200, RENDER_RESPONSE));

    await client.renderTemplate(RENDER_REQUEST);
    await client.renderTemplate(RENDER_REQUEST);

    expect(mockedSslConfig).toHaveBeenCalledTimes(2);
    expect(mockedAgent).toHaveBeenCalledTimes(2);
    for (const { value } of mockedAgent.mock.results) {
      expect(value.close).toHaveBeenCalledTimes(1);
    }
  });

  it('uses a rotated certificate on the next request', async () => {
    const { client } = createClient(TLS);
    mockedFetch.mockResolvedValue(jsonResponse(200, RENDER_RESPONSE));
    mockedSslConfig
      .mockImplementationOnce(() => sslConfigOf('cert-1', 'key-1'))
      .mockImplementationOnce(() => sslConfigOf('cert-2', 'key-2'));

    await client.renderTemplate(RENDER_REQUEST);
    await client.renderTemplate(RENDER_REQUEST);

    expect(mockedAgent.mock.calls[0][0]).toEqual({
      connect: expect.objectContaining({ cert: 'cert-1', key: 'key-1' }),
    });
    expect(mockedAgent.mock.calls[1][0]).toEqual({
      connect: expect.objectContaining({ cert: 'cert-2', key: 'key-2' }),
    });
  });

  it('keeps the render result when closing the agent fails', async () => {
    const { client, logger } = createClient(TLS);
    mockedAgent.mockImplementationOnce(agentThatFailsToClose);
    mockedFetch.mockResolvedValueOnce(jsonResponse(200, RENDER_RESPONSE));

    await expect(client.renderTemplate(RENDER_REQUEST)).resolves.toEqual(RENDER_RESPONSE);
    expect(loggedAt(logger, 'debug')).toContain('socket hang up');
  });

  it('keeps the request error when closing the agent fails', async () => {
    const { client } = createClient(TLS);
    mockedAgent.mockImplementationOnce(agentThatFailsToClose);
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(422, { code: 'render.not_covered', message: 'no' })
    );

    await expect(client.renderTemplate(RENDER_REQUEST)).rejects.toThrow(IacProvisionerRequestError);
  });

  it('sends the trace context of the active span as X-Request-ID and logs it', async () => {
    const { client, logger } = createClient(TLS);
    const spanContext = {
      traceId: '0af7651916cd43dd8448eb211c80319c',
      spanId: 'b7ad6b7169203331',
      traceFlags: 1,
    };
    jest
      .spyOn(context, 'active')
      .mockReturnValue(trace.setSpan(ROOT_CONTEXT, trace.wrapSpanContext(spanContext)));
    mockedFetch.mockResolvedValueOnce(jsonResponse(500, { code: 'render.internal_error' }));

    await expect(client.renderTemplate(RENDER_REQUEST)).rejects.toThrow(
      IacProvisionerUnavailableError
    );

    const traceparent = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01';
    expect(mockedFetch).toHaveBeenCalledWith(
      `${URL}/api/v1/render`,
      expect.objectContaining({ headers: expect.objectContaining({ 'X-Request-ID': traceparent }) })
    );
    expect(loggedAt(logger, 'error')).toContain(`[Request Id: ${traceparent}]`);
  });

  it('sends no X-Request-ID and logs no request id without an active span', async () => {
    const { client, logger } = createClient(TLS);
    mockedFetch.mockResolvedValueOnce(jsonResponse(500, { code: 'render.internal_error' }));

    await expect(client.renderTemplate(RENDER_REQUEST)).rejects.toThrow(
      IacProvisionerUnavailableError
    );

    const [, options] = mockedFetch.mock.calls[0];
    expect((options as { headers: Record<string, string> }).headers).not.toHaveProperty(
      'X-Request-ID'
    );
    expect(loggedAt(logger, 'error')).not.toContain('Request Id');
  });

  it('maps a TLS file that cannot be read to IacProvisionerConfigError', async () => {
    const { client } = createClient(TLS);
    mockedSslConfig.mockImplementationOnce(() => {
      throw new Error('ENOENT: no such file or directory');
    });

    await expect(client.renderTemplate(RENDER_REQUEST)).rejects.toThrow(IacProvisionerConfigError);
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  it('includes templateSha in the render body when the caller supplies it', async () => {
    const { client } = createClient(TLS);
    mockedFetch.mockResolvedValueOnce(jsonResponse(200, RENDER_RESPONSE));

    await client.renderTemplate({ ...RENDER_REQUEST, templateSha: 'sha256:661cb7def1c7101f' });

    expect(mockedFetch).toHaveBeenCalledWith(
      `${URL}/api/v1/render`,
      expect.objectContaining({
        body: JSON.stringify({ ...RENDER_REQUEST, templateSha: 'sha256:661cb7def1c7101f' }),
      })
    );
  });

  it('supports a CA-only TLS config and still verifies the server certificate', async () => {
    const { client } = createClient({ ca: '/path/ca.crt' });
    mockedFetch.mockResolvedValueOnce(jsonResponse(200, RENDER_RESPONSE));

    await client.renderTemplate(RENDER_REQUEST);

    expect(mockedAgent).toHaveBeenCalledWith({
      connect: expect.objectContaining({
        cert: undefined,
        key: undefined,
        ca: '/path/ca.crt',
        rejectUnauthorized: true,
        allowPartialTrustChain: true,
      }),
    });
  });

  it('keeps the default roots when tls.ca is unset', async () => {
    const { client } = createClient({ certificate: '/path/tls.crt', key: '/path/tls.key' });
    mockedFetch.mockResolvedValueOnce(jsonResponse(200, RENDER_RESPONSE));

    await client.renderTemplate(RENDER_REQUEST);

    expect(mockedAgent).toHaveBeenCalledWith({
      connect: expect.objectContaining({ ca: undefined, rejectUnauthorized: true }),
    });
  });

  it('verifies the server certificate with no TLS material at all', async () => {
    const { client } = createClient(undefined);
    mockedFetch.mockResolvedValueOnce(jsonResponse(200, RENDER_RESPONSE));

    await client.renderTemplate(RENDER_REQUEST);

    expect(mockedAgent).toHaveBeenCalledWith({
      connect: expect.objectContaining({
        cert: undefined,
        key: undefined,
        rejectUnauthorized: true,
        allowPartialTrustChain: true,
      }),
    });
  });

  it('logs the request at debug with the TLS material redacted', async () => {
    const { client, logger } = createClient(TLS);
    mockedFetch.mockResolvedValueOnce(jsonResponse(200, RENDER_RESPONSE));

    await client.renderTemplate(RENDER_REQUEST);

    const debugLogged = loggedAt(logger, 'debug');
    expect(debugLogged).toContain(`${URL}/api/v1/render`);
    expect(debugLogged).toContain('cloud_security_posture');
    expect(debugLogged).toContain('"timeoutMs":30000');
    expect(debugLogged).toContain('"certificate":"REDACTED"');
    expect(debugLogged).toContain('"key":"REDACTED"');
    expect(debugLogged).toContain('"ca":"REDACTED"');
    expect(debugLogged).not.toContain('/path/tls.crt');
    expect(debugLogged).not.toContain('/path/tls.key');
    expect(debugLogged).not.toContain('/path/ca.crt');
    expect(debugLogged).toContain('artifact expires at 2026-07-28T12:00:00Z');
  });

  it('never logs the artifactUrl', async () => {
    const { client, logger } = createClient(TLS);
    mockedFetch.mockResolvedValueOnce(jsonResponse(200, RENDER_RESPONSE));

    await client.renderTemplate(RENDER_REQUEST);

    const allLogged = [
      ...logger.info.mock.calls,
      ...logger.error.mock.calls,
      ...logger.warn.mock.calls,
      ...logger.debug.mock.calls,
    ]
      .flat()
      .map(String)
      .join(' ');
    expect(allLogged).not.toContain(ARTIFACT_URL);
    expect(allLogged).not.toContain('X-Amz-Signature');
  });

  it('accepts a render:false response without artifactUrl or expiresAt', async () => {
    const { client, logger } = createClient(TLS);
    const current = {
      templateSha: 'sha256:661cb7def1c7101f',
      render: false,
      blueprint: { id: 'aws/workload_identity_federation', version: '1.5.2' },
    };
    mockedFetch.mockResolvedValueOnce(jsonResponse(200, current));

    const result = await client.renderTemplate(RENDER_REQUEST);

    expect(result).toEqual(current);
    const debugLogged = loggedAt(logger, 'debug');
    expect(debugLogged).toContain('aws/workload_identity_federation@1.5.2');
    expect(debugLogged).not.toContain('artifact expires at');
  });

  it('rejects a 200 body that is missing blueprint', async () => {
    const { client } = createClient(TLS);
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(200, { templateSha: 'sha256:661cb7def1c7101f', render: true })
    );

    await expect(client.renderTemplate(RENDER_REQUEST)).rejects.toThrow(/invalid render body/);
  });

  it('maps a 422 response to IacProvisionerRequestError with the error codes', async () => {
    const { client } = createClient(TLS);
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(422, { code: 'render.not_covered', message: 'pair not covered' })
    );

    const promise = client.renderTemplate(RENDER_REQUEST);
    await expect(promise).rejects.toThrow(IacProvisionerRequestError);
    await promise.catch((error: IacProvisionerRequestError) => {
      expect(error.statusCode).toBe(422);
      expect(error.errorCodes).toEqual(['render.not_covered']);
    });
  });

  it('maps a 5xx response to IacProvisionerUnavailableError', async () => {
    const { client } = createClient(TLS);
    mockedFetch.mockResolvedValueOnce(
      jsonResponse(500, { code: 'render.internal_error', message: 'boom' })
    );

    await expect(client.renderTemplate(RENDER_REQUEST)).rejects.toThrow(
      IacProvisionerUnavailableError
    );
  });

  it('maps a network failure to IacProvisionerUnavailableError and logs its cause', async () => {
    const { client, logger } = createClient(TLS);
    const failure = new TypeError('fetch failed');
    failure.cause = new Error('unable to get issuer certificate');
    mockedFetch.mockRejectedValueOnce(failure);

    await expect(client.renderTemplate(RENDER_REQUEST)).rejects.toThrow(
      IacProvisionerUnavailableError
    );
    const errorLogged = loggedAt(logger, 'error');
    expect(errorLogged).toContain('fetch failed');
    expect(errorLogged).toContain('unable to get issuer certificate');
  });

  it('maps a body that fails to read to IacProvisionerUnavailableError', async () => {
    const { client } = createClient(TLS);
    mockedFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => {
        throw new DOMException('The operation was aborted.', 'AbortError');
      },
    } as any);

    await expect(client.renderTemplate(RENDER_REQUEST)).rejects.toThrow(
      IacProvisionerUnavailableError
    );
  });

  it('aborts the request after the timeout and maps it to IacProvisionerUnavailableError', async () => {
    jest.useFakeTimers();
    const { client } = createClient(TLS);
    mockedFetch.mockImplementationOnce(
      (_url, opts: any) =>
        new Promise((_resolve, reject) => {
          opts.signal.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        })
    );

    const promise = client.renderTemplate(RENDER_REQUEST);
    const assertion = expect(promise).rejects.toThrow(IacProvisionerUnavailableError);
    await jest.advanceTimersByTimeAsync(30_000);
    await assertion;
    jest.useRealTimers();
  });
});

describe('parseIacProvisionerErrors', () => {
  it('parses the single { code, message } shape', () => {
    expect(parseIacProvisionerErrors({ code: 'render.conflict', message: 'conflict' })).toEqual([
      { code: 'render.conflict', message: 'conflict' },
    ]);
  });

  it('parses the { errors: [...] } shape', () => {
    expect(
      parseIacProvisionerErrors({
        errors: [
          { code: 'render.conflict', message: 'a' },
          { code: 'render.protected_path', message: 'b' },
        ],
      })
    ).toEqual([
      { code: 'render.conflict', message: 'a' },
      { code: 'render.protected_path', message: 'b' },
    ]);
  });

  it('returns empty for unknown shapes', () => {
    expect(parseIacProvisionerErrors(undefined)).toEqual([]);
    expect(parseIacProvisionerErrors('nope')).toEqual([]);
    expect(parseIacProvisionerErrors({})).toEqual([]);
  });
});
