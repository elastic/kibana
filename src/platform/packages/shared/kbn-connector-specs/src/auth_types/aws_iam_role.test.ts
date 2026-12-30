/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios, { AxiosHeaders } from 'axios';
import type { AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import type { AuthContext } from '../connector_spec';
import { AwsIamRoleAuth } from './aws_iam_role';

// The jest environment has no Web Crypto. The digest echoes its input so that distinct inputs still
// produce distinct cache keys, and the signature primitive is faked.
jest.mock('./aws_crypto_helpers', () => ({
  sha256Hash: jest.fn(async (message: string) => `digest:${message}`),
  calculateAWSA4Signature: jest.fn(async () => 'bb'.repeat(32)),
}));

const ROLE_ARN = 'arn:aws:iam::123456789012:role/KibanaDynamoDb';
const DYNAMODB_URL = 'https://dynamodb.us-east-1.amazonaws.com/';

const stsSuccess = (expiration: string = '2999-01-01T00:00:00Z') => ({
  data: `<AssumeRoleResponse><AssumeRoleResult><Credentials>
    <AccessKeyId>ASIATEMPORARY</AccessKeyId>
    <SecretAccessKey>temporary-secret</SecretAccessKey>
    <SessionToken>temporary-session-token</SessionToken>
    <Expiration>${expiration}</Expiration>
  </Credentials></AssumeRoleResult></AssumeRoleResponse>`,
});

const stsFailure = (status: number, code: string, message: string) => ({
  response: {
    status,
    data: `<ErrorResponse><Error><Type>Sender</Type><Code>${code}</Code><Message>${message}</Message></Error></ErrorResponse>`,
  },
});

type RequestInterceptor = (
  config: InternalAxiosRequestConfig
) => Promise<InternalAxiosRequestConfig>;

describe('AwsIamRoleAuth', () => {
  const mockStsPost = jest.fn();
  let uniqueId = 0;

  // The credential cache is module-level, so every test uses its own access key id unless it is
  // exercising the cache on purpose.
  const makeSecret = (overrides: Record<string, unknown> = {}) => ({
    accessKeyId: `AKIATEST${uniqueId++}`,
    secretAccessKey: 'base-secret',
    roleArn: ROLE_ARN,
    roleSessionName: 'kibana-connector',
    ...overrides,
  });

  const getInterceptor = async (
    secret: ReturnType<typeof makeSecret>,
    defaults: Record<string, unknown> = {}
  ) => {
    let interceptor: RequestInterceptor | undefined;
    const axiosInstance = {
      defaults,
      post: mockStsPost,
      interceptors: {
        request: {
          use: (fn: RequestInterceptor) => {
            interceptor = fn;
          },
        },
      },
    } as unknown as AxiosInstance;

    await AwsIamRoleAuth.configure({} as AuthContext, axiosInstance, secret);
    if (!interceptor) {
      throw new Error('AwsIamRoleAuth did not register a request interceptor');
    }
    return interceptor;
  };

  const makeRequest = (url: string = DYNAMODB_URL) =>
    ({
      url,
      method: 'post',
      data: '{}',
      headers: new AxiosHeaders({ 'Content-Type': 'application/x-amz-json-1.0' }),
    }) as unknown as InternalAxiosRequestConfig;

  const waitForStsCall = async () => {
    for (let attempt = 0; attempt < 50 && mockStsPost.mock.calls.length === 0; attempt++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(mockStsPost).toHaveBeenCalledTimes(1);
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockStsPost.mockResolvedValue(stsSuccess());
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('signing', () => {
    it('signs AWS requests with the temporary credentials and session token', async () => {
      const interceptor = await getInterceptor(makeSecret());

      const signed = await interceptor(makeRequest());

      expect(signed.headers.get('Authorization')).toContain('Credential=ASIATEMPORARY/');
      expect(signed.headers.get('X-Amz-Security-Token')).toBe('temporary-session-token');
    });

    it('never follows a redirect for a request that carries the session token', async () => {
      const interceptor = await getInterceptor(makeSecret());

      const signed = await interceptor(makeRequest());

      expect(signed.maxRedirects).toBe(0);
    });

    it('leaves non-AWS hosts untouched and does not call STS', async () => {
      const interceptor = await getInterceptor(makeSecret());

      const config = await interceptor(makeRequest('https://example.com/foo'));

      expect(config.headers.get('Authorization')).toBeUndefined();
      expect(config.headers.get('X-Amz-Security-Token')).toBeUndefined();
      expect(mockStsPost).not.toHaveBeenCalled();
    });
  });

  describe('AssumeRole request', () => {
    it('asks STS for the role with the default session name and without an external id', async () => {
      const interceptor = await getInterceptor(makeSecret({ roleSessionName: undefined }));

      await interceptor(makeRequest());

      const [url, body, options] = mockStsPost.mock.calls[0];
      expect(url).toBe('https://sts.us-east-1.amazonaws.com/');
      expect(body).toContain('Action=AssumeRole');
      expect(body).toContain(`RoleArn=${encodeURIComponent(ROLE_ARN)}`);
      expect(body).toContain('RoleSessionName=kibana-connector');
      expect(body).not.toContain('ExternalId');
      expect(options.maxRedirects).toBe(0);
    });

    it('sends the external id and a custom session name, percent-encoded', async () => {
      const interceptor = await getInterceptor(
        makeSecret({ externalId: 'ext/id+1', roleSessionName: 'session@example' })
      );

      await interceptor(makeRequest());

      const [, body] = mockStsPost.mock.calls[0];
      expect(body).toContain(`ExternalId=${encodeURIComponent('ext/id+1')}`);
      expect(body).toContain(`RoleSessionName=${encodeURIComponent('session@example')}`);
    });

    it.each([
      ['us-east-1', 'https://dynamodb.us-east-1.amazonaws.com/'],
      ['af-south-1', 'https://dynamodb.af-south-1.amazonaws.com/'],
      ['us-gov-west-1', 'https://dynamodb.us-gov-west-1.amazonaws.com/'],
    ])('calls the regional STS endpoint and signs for %s', async (region, requestUrl) => {
      const interceptor = await getInterceptor(makeSecret());

      await interceptor(makeRequest(requestUrl));

      const [url, , options] = mockStsPost.mock.calls[0];
      expect(url).toBe(`https://sts.${region}.amazonaws.com/`);
      expect(options.headers.Authorization).toContain(`/${region}/sts/aws4_request`);
    });

    it('does not send the base credentials to a host built from a malformed Region', async () => {
      const interceptor = await getInterceptor(makeSecret());

      await expect(
        interceptor(makeRequest('https://dynamodb.bad_region.amazonaws.com/'))
      ).rejects.toThrow('not a valid AWS Region');
      expect(mockStsPost).not.toHaveBeenCalled();
    });

    it('does not put the base secret access key in the request body', async () => {
      const interceptor = await getInterceptor(makeSecret({ secretAccessKey: 'do-not-leak-me' }));

      await interceptor(makeRequest());

      expect(mockStsPost.mock.calls[0][1]).not.toContain('do-not-leak-me');
    });
  });

  describe('credential cache', () => {
    it('reuses cached credentials across requests', async () => {
      const interceptor = await getInterceptor(makeSecret());

      await interceptor(makeRequest());
      await interceptor(makeRequest());

      expect(mockStsPost).toHaveBeenCalledTimes(1);
    });

    it('shares credentials between connectors that have identical settings', async () => {
      const secret = makeSecret();
      const first = await getInterceptor(secret);
      const second = await getInterceptor({ ...secret });

      await first(makeRequest());
      await second(makeRequest());

      expect(mockStsPost).toHaveBeenCalledTimes(1);
    });

    it('makes one AssumeRole call for concurrent requests on a cold cache', async () => {
      const interceptor = await getInterceptor(makeSecret());

      await Promise.all([interceptor(makeRequest()), interceptor(makeRequest())]);

      expect(mockStsPost).toHaveBeenCalledTimes(1);
    });

    it('does not share credentials between Regions', async () => {
      const interceptor = await getInterceptor(makeSecret());

      await interceptor(makeRequest('https://dynamodb.us-east-1.amazonaws.com/'));
      await interceptor(makeRequest('https://dynamodb.eu-west-1.amazonaws.com/'));

      expect(mockStsPost).toHaveBeenCalledTimes(2);
    });

    it("does not tie the shared AssumeRole call to one caller's abort signal", async () => {
      const controller = new AbortController();
      const interceptor = await getInterceptor(makeSecret(), { signal: controller.signal });

      await interceptor(makeRequest());

      const [, , options] = mockStsPost.mock.calls[0];
      expect(options.signal).toBeInstanceOf(AbortSignal);
      expect(options.signal).not.toBe(controller.signal);
    });

    it('flags the AssumeRole request so the signing interceptor leaves it alone', async () => {
      const interceptor = await getInterceptor(makeSecret());

      await interceptor(makeRequest());

      const [, , options] = mockStsPost.mock.calls[0];
      expect(options.awsSkipSigning).toBe(true);
    });

    it("lets callers stop waiting on their own signal without cancelling the others' wait", async () => {
      let finishSts: (value: ReturnType<typeof stsSuccess>) => void = () => {};
      mockStsPost.mockReturnValueOnce(new Promise((resolve) => (finishSts = resolve)));
      const interceptor = await getInterceptor(makeSecret());
      const starter = new AbortController();
      const joiner = new AbortController();
      const startingCall = interceptor({ ...makeRequest(), signal: starter.signal });
      const joiningCall = interceptor({ ...makeRequest(), signal: joiner.signal });
      const patientCall = interceptor(makeRequest());
      const startingOutcome = startingCall.catch((error: unknown) => error);
      const joiningOutcome = joiningCall.catch((error: unknown) => error);

      // Abort only once AssumeRole is in flight, so each caller is waiting on the shared call.
      await waitForStsCall();
      starter.abort(new Error('starter disconnected'));
      joiner.abort(new Error('joiner disconnected'));

      await expect(startingOutcome).resolves.toEqual(new Error('starter disconnected'));
      await expect(joiningOutcome).resolves.toEqual(new Error('joiner disconnected'));
      // The shared AssumeRole request must not carry either caller's signal.
      const [, , requestConfig] = mockStsPost.mock.calls[0];
      expect(requestConfig.signal.aborted).toBe(false);
      finishSts(stsSuccess());
      const signed = await patientCall;
      expect(signed.headers.get('X-Amz-Security-Token')).toBe('temporary-session-token');
      expect(mockStsPost).toHaveBeenCalledTimes(1);
    });

    it('rejects at once when the caller aborted before asking for credentials', async () => {
      const interceptor = await getInterceptor(makeSecret());
      const controller = new AbortController();
      controller.abort(new Error('already gone'));

      await expect(interceptor({ ...makeRequest(), signal: controller.signal })).rejects.toThrow(
        'already gone'
      );
    });

    it('gives the AssumeRole call a deadline of its own', async () => {
      const interceptor = await getInterceptor(makeSecret(), { timeout: 0 });

      await interceptor(makeRequest());

      const [, , requestConfig] = mockStsPost.mock.calls[0];
      expect(requestConfig.signal).toBeInstanceOf(AbortSignal);
      expect(requestConfig.signal.aborted).toBe(false);
    });

    it('reports a timeout when the deadline passes before STS answers', async () => {
      jest.useFakeTimers();
      mockStsPost.mockImplementationOnce(
        (_url: string, _body: string, { signal }: { signal: AbortSignal }) =>
          new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(new Error('canceled')));
          })
      );
      const interceptor = await getInterceptor(makeSecret());

      const outcome = interceptor(makeRequest());
      const assertion = expect(outcome).rejects.toThrow(
        'AWS STS AssumeRole failed: no response within 30 seconds'
      );
      await jest.advanceTimersByTimeAsync(30_000);

      await assertion;
    });

    it('lets the next request retry after a concurrent AssumeRole failed', async () => {
      const interceptor = await getInterceptor(makeSecret());
      mockStsPost.mockRejectedValueOnce(stsFailure(403, 'AccessDenied', 'denied'));

      const results = await Promise.allSettled([
        interceptor(makeRequest()),
        interceptor(makeRequest()),
      ]);
      await interceptor(makeRequest());

      expect(results.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
      expect(mockStsPost).toHaveBeenCalledTimes(2);
    });

    it('refreshes credentials that are close to expiring', async () => {
      mockStsPost.mockResolvedValue(stsSuccess(new Date(Date.now() + 60_000).toISOString()));
      const interceptor = await getInterceptor(makeSecret());

      await interceptor(makeRequest());
      await interceptor(makeRequest());

      expect(mockStsPost).toHaveBeenCalledTimes(2);
    });

    it('does not serve one connector the credentials another got with a different secret', async () => {
      // Same access key id and role ARN, so a key built from those two alone would collide.
      const accessKeyId = 'AKIASHAREDKEYID';
      const legitimate = await getInterceptor(makeSecret({ accessKeyId }));
      const impostor = await getInterceptor(
        makeSecret({ accessKeyId, secretAccessKey: 'wrong-secret' })
      );

      await legitimate(makeRequest());
      mockStsPost.mockRejectedValueOnce(
        stsFailure(
          403,
          'SignatureDoesNotMatch',
          'The request signature we calculated does not match'
        )
      );

      await expect(impostor(makeRequest())).rejects.toThrow(
        'AWS STS AssumeRole failed [SignatureDoesNotMatch]'
      );
      expect(mockStsPost).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['external id', { externalId: 'other-external-id' }],
      ['session name', { roleSessionName: 'other-session' }],
      ['role ARN', { roleArn: 'arn:aws:iam::123456789012:role/OtherRole' }],
    ])('does not share credentials between connectors with a different %s', async (_, change) => {
      const accessKeyId = `AKIADIFFERENT${uniqueId++}`;
      const first = await getInterceptor(makeSecret({ accessKeyId, externalId: 'external-id' }));
      const second = await getInterceptor(
        makeSecret({ accessKeyId, externalId: 'external-id', ...change })
      );

      await first(makeRequest());
      await second(makeRequest());

      expect(mockStsPost).toHaveBeenCalledTimes(2);
    });

    it('bounds the cache and evicts the oldest entry first', async () => {
      const [firstSecret, ...others] = Array.from({ length: 101 }, () => makeSecret());
      const first = await getInterceptor(firstSecret);
      await first(makeRequest());
      for (const secret of others) {
        await (
          await getInterceptor(secret)
        )(makeRequest());
      }
      expect(mockStsPost).toHaveBeenCalledTimes(101);

      await first(makeRequest());

      expect(mockStsPost).toHaveBeenCalledTimes(102);
    });
  });

  describe('STS errors', () => {
    it('names AssumeRole and the STS error code and message', async () => {
      mockStsPost.mockRejectedValue(
        stsFailure(403, 'AccessDenied', 'User is not authorized to perform: sts:AssumeRole')
      );
      const interceptor = await getInterceptor(makeSecret());

      await expect(interceptor(makeRequest())).rejects.toThrow(
        'AWS STS AssumeRole failed [AccessDenied]: User is not authorized to perform: sts:AssumeRole'
      );
    });

    it('reports the HTTP status when STS returns no error document', async () => {
      mockStsPost.mockRejectedValue({ response: { status: 302, data: '' } });
      const interceptor = await getInterceptor(makeSecret());

      await expect(interceptor(makeRequest())).rejects.toThrow(
        'AWS STS AssumeRole failed: HTTP 302'
      );
    });

    it('reports the transport error when STS cannot be reached', async () => {
      mockStsPost.mockRejectedValue(new Error('getaddrinfo ENOTFOUND sts.amazonaws.com'));
      const interceptor = await getInterceptor(makeSecret());

      await expect(interceptor(makeRequest())).rejects.toThrow(
        'AWS STS AssumeRole failed: getaddrinfo ENOTFOUND sts.amazonaws.com'
      );
    });

    it('rejects a response without credentials', async () => {
      mockStsPost.mockResolvedValue({ data: '<AssumeRoleResponse></AssumeRoleResponse>' });
      const interceptor = await getInterceptor(makeSecret());

      await expect(interceptor(makeRequest())).rejects.toThrow(
        'AWS STS AssumeRole returned an unexpected response'
      );
    });

    it('does not cache a failed AssumeRole', async () => {
      mockStsPost.mockRejectedValueOnce(stsFailure(403, 'AccessDenied', 'denied'));
      const interceptor = await getInterceptor(makeSecret());

      await expect(interceptor(makeRequest())).rejects.toThrow('AccessDenied');
      await interceptor(makeRequest());

      expect(mockStsPost).toHaveBeenCalledTimes(2);
    });
  });

  describe('schema', () => {
    const parse = (value: Record<string, unknown>) =>
      AwsIamRoleAuth.schema.safeParse({
        accessKeyId: 'AKIAEXAMPLE',
        secretAccessKey: 'secret',
        roleArn: ROLE_ARN,
        ...value,
      });

    it('defaults the session name', () => {
      const result = parse({});

      expect(result.success).toBe(true);
      expect(result.data?.roleSessionName).toBe('kibana-connector');
    });

    it.each([
      'arn:aws:iam::123456789012:role/MyRole',
      'arn:aws:iam::123456789012:role/service-role/My_Role+=,.@-',
      'arn:aws-us-gov:iam::123456789012:role/GovRole',
    ])('accepts the role ARN %s', (roleArn) => {
      expect(parse({ roleArn }).success).toBe(true);
    });

    it.each([
      '',
      'MyRole',
      'arn:aws:iam::12345:role/MyRole',
      'arn:aws:iam::123456789012:user/MyUser',
      'arn:aws-cn:iam::123456789012:role/CnRole',
      'arn:aws:iam::123456789012:role/',
      'arn:aws:iam::123456789012:role/My Role',
      `arn:aws:iam::123456789012:role/${'a'.repeat(2048)}`,
    ])('rejects the role ARN %j', (roleArn) => {
      expect(parse({ roleArn }).success).toBe(false);
    });

    it.each([
      [{ accessKeyId: 'A'.repeat(128) }, true],
      [{ accessKeyId: 'A'.repeat(129) }, false],
      [{ secretAccessKey: 's'.repeat(256) }, true],
      [{ secretAccessKey: 's'.repeat(257) }, false],
    ])('validates the base credentials %j as %s', (value, valid) => {
      expect(parse(value).success).toBe(valid);
    });

    it.each([
      [{ externalId: 'partner-123' }, true],
      [{ externalId: 'a/b:c=d,e.f@g+h_i-j' }, true],
      [{ externalId: '' }, true],
      [{ externalId: 'has space' }, false],
      [{ externalId: 'x'.repeat(1225) }, false],
      [{ roleSessionName: 'session@example.com' }, true],
      [{ roleSessionName: 'x'.repeat(64) }, true],
      [{ roleSessionName: 'x'.repeat(65) }, false],
      [{ roleSessionName: 'has space' }, false],
      [{ roleSessionName: 'slash/not-allowed' }, false],
    ])('validates %j as %s', (value, valid) => {
      expect(parse(value).success).toBe(valid);
    });
  });
});

// Actions builds the connector's axios instance with a proxy/TLS agent interceptor registered before
// the auth type is configured and an allowed-hosts interceptor registered after it. These tests use a
// real axios instance to check that the AssumeRole call goes through both, as the connector's own
// requests do.
describe('AwsIamRoleAuth on an instance with the Actions interceptors', () => {
  const agentMarker = { agent: 'custom-agent' };
  let uniqueId = 0;

  const setup = () => {
    const controller = new AbortController();
    const sent: InternalAxiosRequestConfig[] = [];
    const checkedUrls: string[] = [];
    const instance = axios.create({
      signal: controller.signal,
      adapter: async (config) => {
        sent.push(config);
        const isSts = String(config.url).includes('://sts.');
        return {
          data: isSts ? stsSuccess().data : '{}',
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        };
      },
    });
    instance.interceptors.request.use((config) => {
      config.httpsAgent = agentMarker;
      return config;
    });
    const secret = {
      accessKeyId: `AKIAACTIONS${uniqueId++}`,
      secretAccessKey: 'base-secret',
      roleArn: ROLE_ARN,
      roleSessionName: 'kibana-connector',
    };
    const configured = AwsIamRoleAuth.configure({} as AuthContext, instance, secret);
    return { instance, controller, sent, checkedUrls, secret, configured };
  };

  const registerAllowedHosts = (
    instance: AxiosInstance,
    checkedUrls: string[],
    blockedHost?: string
  ) =>
    instance.interceptors.request.use((config) => {
      checkedUrls.push(String(config.url));
      if (blockedHost && String(config.url).includes(blockedHost)) {
        throw new Error(`${blockedHost} is not allowed`);
      }
      return config;
    });

  const callDynamoDb = (instance: AxiosInstance) =>
    instance.post(DYNAMODB_URL, '{}', {
      headers: { 'Content-Type': 'application/x-amz-json-1.0' },
    });

  it('sends AssumeRole through the instance, signed with the base credentials only', async () => {
    const { instance, controller, sent, checkedUrls, secret, configured } = setup();
    await configured;
    registerAllowedHosts(instance, checkedUrls);

    await callDynamoDb(instance);

    // The allowed-hosts check saw the STS endpoint as well as DynamoDB.
    expect(checkedUrls).toEqual([DYNAMODB_URL, 'https://sts.us-east-1.amazonaws.com/']);
    expect(sent).toHaveLength(2);
    const [sts, dynamoDb] = sent;
    // Both requests carry the agent the platform picked for them.
    expect(sts.httpsAgent).toBe(agentMarker);
    expect(dynamoDb.httpsAgent).toBe(agentMarker);
    // AssumeRole is signed once, with the long-lived key and no session token.
    expect(sts.headers.get('Authorization')).toContain(`Credential=${secret.accessKeyId}/`);
    expect(sts.headers.get('X-Amz-Security-Token')).toBeUndefined();
    // The connector's own request is signed with the temporary credentials.
    expect(dynamoDb.headers.get('Authorization')).toContain('Credential=ASIATEMPORARY/');
    expect(dynamoDb.headers.get('X-Amz-Security-Token')).toBe('temporary-session-token');
    // AssumeRole runs on its own signal, so the execution's signal cannot cancel the shared call.
    expect(dynamoDb.signal).toBe(controller.signal);
    expect(sts.signal).toBeInstanceOf(AbortSignal);
    expect(sts.signal).not.toBe(controller.signal);
    expect(sts.maxRedirects).toBe(0);
  });

  it('fails without sending the request when the STS host is not allowed', async () => {
    const { instance, sent, checkedUrls, configured } = setup();
    await configured;
    registerAllowedHosts(instance, checkedUrls, 'sts.us-east-1.amazonaws.com');

    await expect(callDynamoDb(instance)).rejects.toThrow(
      'AWS STS AssumeRole failed: sts.us-east-1.amazonaws.com is not allowed'
    );
    expect(sent).toHaveLength(0);
  });
});
