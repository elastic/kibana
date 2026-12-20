/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { v4 as uuidv4 } from 'uuid';
import type { DeprecatedConfigDetails } from '@kbn/config';
import { configDeprecationFactory } from '@kbn/config';
import { config, HttpConfig } from './http_config';
import { cspConfig } from './csp';
import { permissionsPolicyConfig } from './permissions_policy';
import { ExternalUrlConfig } from './external_url';

const validHostnames = ['www.example.com', '8.8.8.8', '::1', 'localhost', '0.0.0.0'];
const invalidHostnames = ['asdf$%^', '0'];

let mockHostname = 'kibana-hostname';

jest.mock('node:os', () => {
  const original = jest.requireActual('node:os');

  return {
    ...original,
    hostname: () => mockHostname,
  };
});

beforeEach(() => {
  mockHostname = 'kibana-hostname';
});

test('has defaults for config', () => {
  const httpSchema = config.schema;
  const obj = {};
  expect(httpSchema.validate(obj)).toMatchSnapshot();
});

test('accepts valid hostnames', () => {
  for (const val of validHostnames) {
    const { host } = config.schema.validate({ host: val });
    expect({ host }).toMatchSnapshot();
  }
});

test('throws if invalid hostname', () => {
  for (const host of invalidHostnames) {
    const httpSchema = config.schema;
    expect(() => httpSchema.validate({ host })).toThrowErrorMatchingSnapshot();
  }
});

describe('requestId', () => {
  test('accepts valid ip addresses', () => {
    const {
      requestId: { ipAllowlist },
    } = config.schema.validate({
      requestId: {
        allowFromAnyIp: false,
        ipAllowlist: ['0.0.0.0', '123.123.123.123', '1200:0000:AB00:1234:0000:2552:7777:1313'],
      },
    });
    expect(ipAllowlist).toMatchInlineSnapshot(`
      Array [
        "0.0.0.0",
        "123.123.123.123",
        "1200:0000:AB00:1234:0000:2552:7777:1313",
      ]
    `);
  });

  test('rejects invalid ip addresses', () => {
    expect(() => {
      config.schema.validate({
        requestId: {
          allowFromAnyIp: false,
          ipAllowlist: ['1200:0000:AB00:1234:O000:2552:7777:1313', '[2001:db8:0:1]:80'],
        },
      });
    }).toThrowErrorMatchingInlineSnapshot(
      `"[requestId.ipAllowlist.0]: value must be a valid ipv4 or ipv6 address"`
    );
  });

  test('rejects if allowFromAnyIp is `true` and `ipAllowlist` is non-empty', () => {
    expect(() => {
      config.schema.validate({
        requestId: {
          allowFromAnyIp: true,
          ipAllowlist: ['0.0.0.0', '123.123.123.123', '1200:0000:AB00:1234:0000:2552:7777:1313'],
        },
      });
    }).toThrowErrorMatchingInlineSnapshot(
      `"[requestId]: allowFromAnyIp must be set to 'false' if any values are specified in ipAllowlist"`
    );

    expect(() => {
      config.schema.validate({
        requestId: {
          allowFromAnyIp: true,
          ipAllowlist: ['0.0.0.0', '123.123.123.123', '1200:0000:AB00:1234:0000:2552:7777:1313'],
        },
      });
    }).toThrowErrorMatchingInlineSnapshot(
      `"[requestId]: allowFromAnyIp must be set to 'false' if any values are specified in ipAllowlist"`
    );
  });
});

test('can specify max payload as string', () => {
  const obj = {
    maxPayload: '2mb',
  };
  const configValue = config.schema.validate(obj);
  expect(configValue.maxPayload.getValueInBytes()).toBe(2 * 1024 * 1024);
});

describe('shutdownTimeout', () => {
  test('can specify a valid shutdownTimeout', () => {
    const configValue = config.schema.validate({ shutdownTimeout: '5s' });
    expect(configValue.shutdownTimeout.asMilliseconds()).toBe(5000);
  });

  test('can specify a valid shutdownTimeout (lower-edge of 1 second)', () => {
    const configValue = config.schema.validate({ shutdownTimeout: '1s' });
    expect(configValue.shutdownTimeout.asMilliseconds()).toBe(1000);
  });

  test('can specify a valid shutdownTimeout (upper-edge of 2 minutes)', () => {
    const configValue = config.schema.validate({ shutdownTimeout: '2m' });
    expect(configValue.shutdownTimeout.asMilliseconds()).toBe(120000);
  });

  test('should error if below 1s', () => {
    expect(() => config.schema.validate({ shutdownTimeout: '100ms' })).toThrow(
      '[shutdownTimeout]: the value should be between 1 second and 2 minutes'
    );
  });

  test('should error if over 2 minutes', () => {
    expect(() => config.schema.validate({ shutdownTimeout: '3m' })).toThrow(
      '[shutdownTimeout]: the value should be between 1 second and 2 minutes'
    );
  });
});

describe('basePath', () => {
  test('throws if missing prepended slash', () => {
    const httpSchema = config.schema;
    const obj = {
      basePath: 'foo',
    };
    expect(() => httpSchema.validate(obj)).toThrowErrorMatchingSnapshot();
  });

  test('throws if appends a slash', () => {
    const httpSchema = config.schema;
    const obj = {
      basePath: '/foo/',
    };
    expect(() => httpSchema.validate(obj)).toThrowErrorMatchingSnapshot();
  });

  test('throws if is an empty string', () => {
    const httpSchema = config.schema;
    const obj = {
      basePath: '',
    };
    expect(() => httpSchema.validate(obj)).toThrowErrorMatchingSnapshot();
  });

  test('throws if not specified, but rewriteBasePath is set', () => {
    const httpSchema = config.schema;
    const obj = {
      rewriteBasePath: true,
    };
    expect(() => httpSchema.validate(obj)).toThrowErrorMatchingSnapshot();
  });
});

describe('publicBaseUrl', () => {
  test('throws if invalid HTTP(S) URL', () => {
    const httpSchema = config.schema;
    expect(() =>
      httpSchema.validate({ publicBaseUrl: 'myhost.com' })
    ).toThrowErrorMatchingInlineSnapshot(
      `"[publicBaseUrl]: expected URI with scheme [http|https]."`
    );
    expect(() =>
      httpSchema.validate({ publicBaseUrl: '//myhost.com' })
    ).toThrowErrorMatchingInlineSnapshot(
      `"[publicBaseUrl]: expected URI with scheme [http|https]."`
    );
    expect(() =>
      httpSchema.validate({ publicBaseUrl: 'ftp://myhost.com' })
    ).toThrowErrorMatchingInlineSnapshot(
      `"[publicBaseUrl]: expected URI with scheme [http|https]."`
    );
  });

  test('throws if includes hash, query, or auth', () => {
    const httpSchema = config.schema;
    expect(() =>
      httpSchema.validate({ publicBaseUrl: 'http://myhost.com/?a=b' })
    ).toThrowErrorMatchingInlineSnapshot(
      `"[publicBaseUrl] may only contain a protocol, host, port, and pathname"`
    );
    expect(() =>
      httpSchema.validate({ publicBaseUrl: 'http://myhost.com/#a' })
    ).toThrowErrorMatchingInlineSnapshot(
      `"[publicBaseUrl] may only contain a protocol, host, port, and pathname"`
    );
    expect(() =>
      httpSchema.validate({ publicBaseUrl: 'http://user:pass@myhost.com' })
    ).toThrowErrorMatchingInlineSnapshot(
      `"[publicBaseUrl] may only contain a protocol, host, port, and pathname"`
    );
  });

  test('throws if basePath and publicBaseUrl are specified, but do not match', () => {
    const httpSchema = config.schema;
    expect(() =>
      httpSchema.validate({
        basePath: '/foo',
        publicBaseUrl: 'https://myhost.com/',
      })
    ).toThrowErrorMatchingInlineSnapshot(
      `"[publicBaseUrl] must contain the [basePath]: / !== /foo"`
    );
  });

  test('does not throw if valid URL and matches basePath', () => {
    const httpSchema = config.schema;
    expect(() => httpSchema.validate({ publicBaseUrl: 'http://myhost.com' })).not.toThrow();
    expect(() => httpSchema.validate({ publicBaseUrl: 'http://myhost.com/' })).not.toThrow();
    expect(() => httpSchema.validate({ publicBaseUrl: 'https://myhost.com' })).not.toThrow();
    expect(() =>
      httpSchema.validate({ publicBaseUrl: 'https://myhost.com/foo', basePath: '/foo' })
    ).not.toThrow();
    expect(() => httpSchema.validate({ publicBaseUrl: 'http://myhost.com:8080' })).not.toThrow();
    expect(() =>
      httpSchema.validate({ publicBaseUrl: 'http://myhost.com:4/foo', basePath: '/foo' })
    ).not.toThrow();
  });
});

describe('selfHttp', () => {
  test('defaults to automatic targeting', () => {
    expect(config.schema.validate({}).selfHttp).toEqual({
      target: 'auto',
      maxRedirects: 0,
      ssl: { verificationMode: 'full' },
    });
  });

  test('accepts local target', () => {
    expect(config.schema.validate({ selfHttp: { target: 'local' } }).selfHttp.target).toBe('local');
  });

  test('accepts outbound certificate authorities for an automatic HTTPS public target', () => {
    expect(
      config.schema.validate({
        publicBaseUrl: 'https://kibana.example.com',
        selfHttp: {
          ssl: { certificateAuthorities: ['/path/to/ca.pem'] },
        },
      }).selfHttp
    ).toEqual({
      target: 'auto',
      maxRedirects: 0,
      ssl: { verificationMode: 'full', certificateAuthorities: ['/path/to/ca.pem'] },
    });
  });

  test.each([
    {
      name: 'local target',
      value: {
        publicBaseUrl: 'https://kibana.example.com',
        selfHttp: {
          target: 'local' as const,
          ssl: { certificateAuthorities: '/path/to/ca.pem' },
        },
      },
    },
    {
      name: 'missing public base URL',
      value: {
        selfHttp: { ssl: { certificateAuthorities: '/path/to/ca.pem' } },
      },
    },
    {
      name: 'HTTP public target',
      value: {
        publicBaseUrl: 'http://kibana.example.com',
        selfHttp: { ssl: { certificateAuthorities: '/path/to/ca.pem' } },
      },
    },
    {
      name: 'HTTP self URL and HTTPS public base URL',
      value: {
        publicBaseUrl: 'https://kibana.example.com',
        selfHttp: {
          url: 'http://kibana.internal.example.com',
          ssl: { certificateAuthorities: '/path/to/ca.pem' },
        },
      },
    },
  ])('rejects outbound certificate authorities with $name', ({ value }) => {
    expect(() => config.schema.validate(value)).toThrow(
      '[selfHttp.ssl.certificateAuthorities] can only be used when [selfHttp.target] is [auto] and [selfHttp.url] or [publicBaseUrl] uses HTTPS'
    );
  });

  test('accepts outbound certificate authorities for an HTTPS self URL', () => {
    expect(
      config.schema.validate({
        selfHttp: {
          url: 'https://kibana.internal.example.com',
          ssl: { certificateAuthorities: ['/path/to/ca.pem'] },
        },
      }).selfHttp.ssl.certificateAuthorities
    ).toEqual(['/path/to/ca.pem']);
  });

  describe('url', () => {
    test('is not set by default', () => {
      expect(config.schema.validate({}).selfHttp.url).toBeUndefined();
    });

    test.each([
      { value: { selfHttp: { url: 'https://kibana.internal.example.com' } } },
      { value: { selfHttp: { url: 'https://kibana.internal.example.com:9243/' } } },
      { value: { selfHttp: { url: 'http://kibana.internal.example.com/foo' }, basePath: '/foo' } },
      {
        value: {
          publicBaseUrl: 'https://kibana.example.com',
          selfHttp: { url: 'https://kibana.internal.example.com' },
        },
      },
    ])('accepts $value', ({ value }) => {
      expect(config.schema.validate(value).selfHttp.url).toBe(value.selfHttp.url);
    });

    test.each(['kibana.internal.example.com', '//kibana.internal.example.com', 'ftp://host'])(
      'rejects %s',
      (selfUrl) => {
        expect(() => config.schema.validate({ selfHttp: { url: selfUrl } })).toThrow(
          '[selfHttp.url]: expected URI with scheme [http|https].'
        );
      }
    );

    test.each(['https://host/?a=b', 'https://host/#a', 'https://user:pass@host'])(
      'rejects %s because it has more than a protocol, host, port, and pathname',
      (selfUrl) => {
        expect(() => config.schema.validate({ selfHttp: { url: selfUrl } })).toThrow(
          '[selfHttp.url] may only contain a protocol, host, port, and pathname'
        );
      }
    );

    test('rejects a URL that does not contain the basePath', () => {
      expect(() =>
        config.schema.validate({
          basePath: '/foo',
          selfHttp: { url: 'https://kibana.internal.example.com/' },
        })
      ).toThrow('[selfHttp.url] must contain the [basePath]: / !== /foo');
    });

    test('rejects a URL with the local target', () => {
      expect(() =>
        config.schema.validate({
          selfHttp: { url: 'https://kibana.internal.example.com', target: 'local' },
        })
      ).toThrow('[selfHttp.url] can only be used when [selfHttp.target] is [auto]');
    });
  });

  test('rejects unsupported targets', () => {
    expect(() => config.schema.validate({ selfHttp: { target: 'inject' } })).toThrow(
      '[selfHttp.target]'
    );
  });

  test.each(['none', 'certificate', 'full'] as const)(
    'accepts outbound verification mode %s',
    (verificationMode) => {
      expect(
        config.schema.validate({ selfHttp: { ssl: { verificationMode } } }).selfHttp.ssl
          .verificationMode
      ).toBe(verificationMode);
    }
  );

  test('accepts maxRedirects in range', () => {
    expect(config.schema.validate({ selfHttp: { maxRedirects: 5 } }).selfHttp.maxRedirects).toBe(5);
  });

  test.each([-1, 21, 1.5])('rejects invalid maxRedirects %s', (maxRedirects) => {
    expect(() => config.schema.validate({ selfHttp: { maxRedirects } })).toThrow(
      '[selfHttp.maxRedirects]'
    );
  });

  test('rejects unsupported verification modes', () => {
    expect(() =>
      config.schema.validate({ selfHttp: { ssl: { verificationMode: 'partial' } } })
    ).toThrow('[selfHttp.ssl.verificationMode]');
  });

  test.each([
    {
      name: 'local target',
      value: { selfHttp: { target: 'local' as const, ssl: { verificationMode: 'none' as const } } },
    },
    {
      name: 'missing public base URL',
      value: { selfHttp: { ssl: { verificationMode: 'none' as const } } },
    },
    {
      name: 'HTTPS public target',
      value: {
        publicBaseUrl: 'https://kibana.example.com',
        selfHttp: { ssl: { verificationMode: 'none' as const } },
      },
    },
  ])('accepts an outbound verification mode with $name', ({ value }) => {
    expect(() => config.schema.validate(value)).not.toThrow();
  });
});

test('accepts only valid uuids for server.uuid', () => {
  const httpSchema = config.schema;
  expect(() => httpSchema.validate({ uuid: uuidv4() })).not.toThrow();
  expect(() => httpSchema.validate({ uuid: 'not an uuid' })).toThrowErrorMatchingInlineSnapshot(
    `"[uuid]: must be a valid uuid"`
  );
});

describe('server.name', () => {
  test('uses os.hostname() as default for server.name', () => {
    const httpSchema = config.schema;
    const validated = httpSchema.validate({});
    expect(validated.name).toEqual('kibana-hostname');
  });

  test('removes non-ascii characters from os.hostname() when used as default', () => {
    mockHostname = 'Apple’s amazing idea♥';
    const httpSchema = config.schema;
    const validated = httpSchema.validate({});
    expect(validated.name).toEqual('Apples amazing idea');
  });
});

test('throws if xsrf.allowlist element does not start with a slash', () => {
  const httpSchema = config.schema;
  const obj = {
    xsrf: {
      allowlist: ['/valid-path', 'invalid-path'],
    },
  };
  expect(() => httpSchema.validate(obj)).toThrowErrorMatchingInlineSnapshot(
    `"[xsrf.allowlist.1]: must start with a slash"`
  );
});

describe('xsrf.allowedSchemes', () => {
  it('rejects schemes outside the apikey/bearer safe set', () => {
    const httpSchema = config.schema;
    expect(() => httpSchema.validate({ xsrf: { allowedSchemes: ['basic'] } })).toThrow(
      /xsrf\.allowedSchemes/
    );
    expect(() => httpSchema.validate({ xsrf: { allowedSchemes: ['foo'] } })).toThrow(
      /xsrf\.allowedSchemes/
    );
  });

  it('accepts the canonical apikey and bearer literals unchanged and an empty list', () => {
    const httpSchema = config.schema;
    expect(
      httpSchema.validate({ xsrf: { allowedSchemes: ['apikey', 'bearer'] } }).xsrf.allowedSchemes
    ).toEqual(['apikey', 'bearer']);
    expect(
      httpSchema.validate({ xsrf: { allowedSchemes: ['bearer'] } }).xsrf.allowedSchemes
    ).toEqual(['bearer']);
    expect(
      httpSchema.validate({ xsrf: { allowedSchemes: [] } }, { serverless: true }).xsrf
        .allowedSchemes
    ).toEqual([]);
  });

  it('defaults to apikey and bearer on serverless and empty on traditional', () => {
    const httpSchema = config.schema;
    expect(httpSchema.validate({}, { serverless: true }).xsrf.allowedSchemes).toEqual([
      'apikey',
      'bearer',
    ]);
    expect(httpSchema.validate({}, { traditional: true }).xsrf.allowedSchemes).toEqual([]);
  });
});

test('accepts any type of objects for custom headers', () => {
  const httpSchema = config.schema;
  const obj = {
    customResponseHeaders: {
      string: 'string',
      bool: true,
      number: 12,
      array: [1, 2, 3],
      nested: {
        foo: 1,
        bar: 'dolly',
      },
    },
  };
  expect(() => httpSchema.validate(obj)).not.toThrow();
});

test('forbids the "location" custom response header', () => {
  const httpSchema = config.schema;
  const obj = {
    customResponseHeaders: {
      location: 'string',
      Location: 'string',
      lOcAtIoN: 'string',
    },
  };
  expect(() => httpSchema.validate(obj)).toThrowErrorMatchingInlineSnapshot(
    `"[customResponseHeaders]: The following custom response headers are not allowed to be set: location, Location, lOcAtIoN"`
  );
});

test('forbids the "refresh" custom response header', () => {
  const httpSchema = config.schema;
  const obj = {
    customResponseHeaders: {
      refresh: 'string',
      Refresh: 'string',
      rEfReSh: 'string',
    },
  };
  expect(() => httpSchema.validate(obj)).toThrowErrorMatchingInlineSnapshot(
    `"[customResponseHeaders]: The following custom response headers are not allowed to be set: refresh, Refresh, rEfReSh"`
  );
});

describe('with TLS', () => {
  test('throws if TLS is enabled but `redirectHttpFromPort` is equal to `port`', () => {
    const httpSchema = config.schema;
    const obj = {
      port: 1234,
      ssl: {
        certificate: '/path/to/certificate',
        enabled: true,
        key: '/path/to/key',
        redirectHttpFromPort: 1234,
      },
    };
    expect(() => httpSchema.validate(obj)).toThrowErrorMatchingSnapshot();
  });
});

test('can specify socket timeouts', () => {
  const obj = {
    keepaliveTimeout: 1e5,
    socketTimeout: 5e5,
  };
  const { keepaliveTimeout, socketTimeout } = config.schema.validate(obj);
  expect(keepaliveTimeout).toBe(1e5);
  expect(socketTimeout).toBe(5e5);
});

test('can specify payload timeouts', () => {
  const obj = {
    payloadTimeout: 654321,
  };
  const { payloadTimeout } = config.schema.validate(obj);
  expect(payloadTimeout).toBe(654321);
});

describe('with compression', () => {
  test('accepts valid referrer whitelist', () => {
    const {
      compression: { referrerWhitelist },
    } = config.schema.validate({
      compression: {
        referrerWhitelist: validHostnames,
      },
    });

    expect(referrerWhitelist).toMatchSnapshot();
  });

  test('throws if invalid referrer whitelist', () => {
    const httpSchema = config.schema;
    const nonEmptyArray = {
      compression: {
        referrerWhitelist: invalidHostnames,
      },
    };
    const emptyArray = {
      compression: {
        referrerWhitelist: [],
      },
    };
    expect(() => httpSchema.validate(nonEmptyArray)).toThrowErrorMatchingSnapshot();
    expect(() => httpSchema.validate(emptyArray)).toThrowErrorMatchingSnapshot();
  });

  test('throws if referrer whitelist is specified and compression is disabled', () => {
    const httpSchema = config.schema;
    const obj = {
      compression: {
        enabled: false,
        referrerWhitelist: validHostnames,
      },
    };
    expect(() => httpSchema.validate(obj)).toThrowErrorMatchingSnapshot();
  });
});

describe('compression.brotli', () => {
  describe('enabled', () => {
    it('defaults to `false`', () => {
      expect(config.schema.validate({}).compression.brotli.enabled).toEqual(false);
    });
  });
  describe('quality', () => {
    it('defaults to `3`', () => {
      expect(config.schema.validate({}).compression.brotli.quality).toEqual(3);
    });
    it('does not accepts value superior to `11`', () => {
      expect(() =>
        config.schema.validate({ compression: { brotli: { quality: 12 } } })
      ).toThrowErrorMatchingInlineSnapshot(
        `"[compression.brotli.quality]: Value must be equal to or lower than [11]."`
      );
    });
    it('does not accepts value inferior to `0`', () => {
      expect(() =>
        config.schema.validate({ compression: { brotli: { quality: -1 } } })
      ).toThrowErrorMatchingInlineSnapshot(
        `"[compression.brotli.quality]: Value must be equal to or greater than [0]."`
      );
    });
  });
});

describe('cors', () => {
  describe('allowOrigin', () => {
    it('list cannot be empty', () => {
      expect(() =>
        config.schema.validate({
          cors: {
            allowOrigin: [],
          },
        })
      ).toThrowErrorMatchingInlineSnapshot(`
        "[cors.allowOrigin]: types that failed validation:
        - [cors.allowOrigin.0]: array size is [0], but cannot be smaller than [1]
        - [cors.allowOrigin.1]: array size is [0], but cannot be smaller than [1]"
      `);
    });

    it('list of valid URLs', () => {
      const allowOrigin = ['http://127.0.0.1:3000', 'https://elastic.co'];
      expect(
        config.schema.validate({
          cors: { allowOrigin },
        }).cors.allowOrigin
      ).toStrictEqual(allowOrigin);

      expect(() =>
        config.schema.validate({
          cors: {
            allowOrigin: ['*://elastic.co/*'],
          },
        })
      ).toThrow();
    });

    it('can be configured as "*" wildcard', () => {
      expect(config.schema.validate({ cors: { allowOrigin: ['*'] } }).cors.allowOrigin).toEqual([
        '*',
      ]);
    });

    it('cannot mix wildcard "*" with valid URLs', () => {
      expect(
        () =>
          config.schema.validate({ cors: { allowOrigin: ['*', 'https://elastic.co'] } }).cors
            .allowOrigin
      ).toThrowErrorMatchingInlineSnapshot(`
        "[cors.allowOrigin]: types that failed validation:
        - [cors.allowOrigin.0.0]: expected URI with scheme [http|https].
        - [cors.allowOrigin.1.1]: expected value to equal [*]"
      `);
    });
  });
  describe('credentials', () => {
    it('cannot use wildcard allowOrigin if "credentials: true"', () => {
      expect(
        () =>
          config.schema.validate({ cors: { allowCredentials: true, allowOrigin: ['*'] } }).cors
            .allowOrigin
      ).toThrowErrorMatchingInlineSnapshot(
        `"[cors]: Cannot specify wildcard origin \\"*\\" with \\"credentials: true\\". Please provide a list of allowed origins."`
      );
      expect(
        () => config.schema.validate({ cors: { allowCredentials: true } }).cors.allowOrigin
      ).toThrowErrorMatchingInlineSnapshot(
        `"[cors]: Cannot specify wildcard origin \\"*\\" with \\"credentials: true\\". Please provide a list of allowed origins."`
      );
    });
  });
});

test('oas is disabled by default', () => {
  const { oas } = config.schema.validate({});
  expect(oas.enabled).toBe(false);
});

describe('versioned', () => {
  it('defaults version resolution "oldest" not in dev', () => {
    expect(config.schema.validate({}, { dev: undefined })).toMatchObject({
      versioned: { versionResolution: 'oldest' },
    });
    expect(config.schema.validate({}, { dev: false })).toMatchObject({
      versioned: { versionResolution: 'oldest' },
    });
  });

  it('does not allow "none" when not in dev', () => {
    expect(() =>
      config.schema.validate({ versioned: { versionResolution: 'none' } }, { dev: false })
    ).toThrow(/failed validation/);
  });

  it('defaults version resolution "oldest" when in dev', () => {
    expect(config.schema.validate({}, { dev: true })).toMatchObject({
      versioned: { versionResolution: 'oldest' },
    });
  });
});

describe('serverTiming', () => {
  it('defaults to true in dev', () => {
    expect(config.schema.validate({}, { dev: true })).toMatchObject({
      serverTiming: true,
    });
  });

  it('defaults to false in production', () => {
    expect(config.schema.validate({}, { dev: false })).toMatchObject({
      serverTiming: false,
    });
  });

  it('allows enabling in dev', () => {
    expect(config.schema.validate({ serverTiming: true }, { dev: true })).toMatchObject({
      serverTiming: true,
    });
  });

  it('allows disabling in dev', () => {
    expect(config.schema.validate({ serverTiming: false }, { dev: true })).toMatchObject({
      serverTiming: false,
    });
  });

  it('throws when trying to enable in production', () => {
    expect(() => config.schema.validate({ serverTiming: true }, { dev: false })).toThrow();
  });
});

describe('serverTimingElasticsearch', () => {
  it('defaults to true in dev', () => {
    expect(config.schema.validate({}, { dev: true })).toMatchObject({
      serverTimingElasticsearch: true,
    });
  });

  it('defaults to false in production', () => {
    expect(config.schema.validate({}, { dev: false })).toMatchObject({
      serverTimingElasticsearch: false,
    });
  });

  it('allows enabling in dev', () => {
    expect(
      config.schema.validate({ serverTimingElasticsearch: true }, { dev: true })
    ).toMatchObject({
      serverTimingElasticsearch: true,
    });
  });

  it('allows disabling in dev', () => {
    expect(
      config.schema.validate({ serverTimingElasticsearch: false }, { dev: true })
    ).toMatchObject({
      serverTimingElasticsearch: false,
    });
  });

  it('throws when trying to enable in production', () => {
    expect(() =>
      config.schema.validate({ serverTimingElasticsearch: true }, { dev: false })
    ).toThrow();
  });
});

describe('restrictInternalApis', () => {
  it('is allowed on serverless and traditional', () => {
    expect(() => config.schema.validate({ restrictInternalApis: false }, {})).not.toThrow();
    expect(() => config.schema.validate({ restrictInternalApis: true }, {})).not.toThrow();
    expect(
      config.schema.validate({ restrictInternalApis: true }, { serverless: true })
    ).toMatchObject({
      restrictInternalApis: true,
    });
    expect(
      config.schema.validate({ restrictInternalApis: true }, { traditional: true })
    ).toMatchObject({
      restrictInternalApis: true,
    });
  });
  it('defaults to true', () => {
    expect(
      config.schema.validate({ restrictInternalApis: undefined }, { serverless: true })
    ).toMatchObject({ restrictInternalApis: true });
    expect(
      config.schema.validate({ restrictInternalApis: undefined }, { traditional: true })
    ).toMatchObject({ restrictInternalApis: true });
  });
});

describe('excludeRoutes', () => {
  it('defaults to empty array', () => {
    expect(config.schema.validate({}).excludeRoutes).toEqual([]);
  });

  it('accepts a list of paths', () => {
    expect(config.schema.validate({ excludeRoutes: ['/api/status'] })).toMatchObject({
      excludeRoutes: ['/api/status'],
    });
  });

  it('rejects entries without a leading slash', () => {
    expect(() => config.schema.validate({ excludeRoutes: ['api/status'] })).toThrow(
      'must start with a slash'
    );
  });
});

describe('cdn', () => {
  it('allows correct URL', () => {
    expect(config.schema.validate({ cdn: { url: 'https://cdn.example.com' } })).toMatchObject({
      cdn: { url: 'https://cdn.example.com' },
    });
  });
  it('can be "unset" using "null"', () => {
    expect(config.schema.validate({ cdn: { url: null } })).toMatchObject({
      cdn: { url: null },
    });
  });
  it.each([['foo'], ['http:./']])('throws for invalid URL %s', (url) => {
    expect(() => config.schema.validate({ cdn: { url } })).toThrow(
      /expected URI with scheme \[http\|https\]/
    );
  });
  it.each([
    ['https://cdn.example.com:1234/asd?thing=1', 'URL query string not allowed'],
    ['https://cdn.example.com:1234/asd#cool', 'URL fragment not allowed'],
    [
      'https://cdn.example.com:1234/asd?thing=1#cool',
      'URL fragment not allowed, but found "#cool"\nURL query string not allowed, but found "?thing=1"',
    ],
  ])('throws for disallowed values %s', (url, expecterError) => {
    expect(() => config.schema.validate({ cdn: { url } })).toThrow(expecterError);
  });
});

describe('http1 protocol', () => {
  it('uses http1 as default if protocol is empty and ssl is not enabled', () => {
    expect(
      config.schema.validate({
        ssl: {
          enabled: false,
        },
      })
    ).toEqual(
      expect.objectContaining({
        protocol: 'http1',
      })
    );
  });
});

describe('http2 protocol', () => {
  it('throws if http2 is enabled but TLS is not', () => {
    expect(() =>
      config.schema.validate({
        protocol: 'http2',
        ssl: {
          enabled: false,
        },
      })
    ).toThrowErrorMatchingInlineSnapshot(
      `"http2 requires TLS to be enabled. Use 'http2.allowUnsecure: true' to allow running http2 without a valid h2c setup"`
    );
  });
  it('throws if http2 is enabled but TLS has no suitable versions', () => {
    expect(() =>
      config.schema.validate({
        protocol: 'http2',
        ssl: {
          enabled: true,
          supportedProtocols: ['TLSv1.1'],
          certificate: '/path/to/certificate',
          key: '/path/to/key',
        },
      })
    ).toThrowErrorMatchingInlineSnapshot(
      `"http2 requires 'ssl.supportedProtocols' to include TLSv1.2 or TLSv1.3. Use 'http2.allowUnsecure: true' to allow running http2 without a valid h2c setup"`
    );
  });
  it('does not throws if http2 is enabled and TLS is not if http2.allowUnsecure is true', () => {
    expect(
      config.schema.validate({
        protocol: 'http2',
        http2: {
          allowUnsecure: true,
        },
        ssl: {
          enabled: false,
        },
      })
    ).toEqual(
      expect.objectContaining({
        protocol: 'http2',
      })
    );
  });
  it('does not throws if supportedProtocols are not valid for h2c if http2.allowUnsecure is true', () => {
    expect(
      config.schema.validate({
        protocol: 'http2',
        http2: {
          allowUnsecure: true,
        },
        ssl: {
          enabled: true,
          supportedProtocols: ['TLSv1.1'],
          certificate: '/path/to/certificate',
          key: '/path/to/key',
        },
      })
    ).toEqual(
      expect.objectContaining({
        protocol: 'http2',
      })
    );
  });
  it('uses http2 as default if protocol is empty and ssl is enabled', () => {
    expect(
      config.schema.validate({
        ssl: {
          enabled: true,
          supportedProtocols: ['TLSv1.2'],
          certificate: '/path/to/certificate',
          key: '/path/to/key',
        },
      })
    ).toEqual(
      expect.objectContaining({
        protocol: 'http2',
      })
    );
  });
});

describe('prototypeHardening', () => {
  it('defaults to true', () => {
    expect(config.schema.validate({}).prototypeHardening).toBe(true);
  });

  it('can be set to false', () => {
    expect(config.schema.validate({ prototypeHardening: false }).prototypeHardening).toBe(false);
  });
});

describe('HttpConfig', () => {
  it('converts customResponseHeaders to strings or arrays of strings', () => {
    const httpSchema = config.schema;
    const rawConfig = httpSchema.validate({
      customResponseHeaders: {
        string: 'string',
        bool: true,
        number: 12,
        array: [1, 2, 3],
        nested: {
          foo: 1,
          bar: 'dolly',
        },
      },
    });
    const rawCspConfig = cspConfig.schema.validate({});
    const rawPermissionsPolicyConfig = permissionsPolicyConfig.schema.validate({});
    const httpConfig = new HttpConfig(
      rawConfig,
      rawCspConfig,
      ExternalUrlConfig.DEFAULT,
      rawPermissionsPolicyConfig
    );

    expect(httpConfig.customResponseHeaders).toEqual({
      string: 'string',
      bool: 'true',
      number: '12',
      array: ['1', '2', '3'],
      nested: '{"foo":1,"bar":"dolly"}',
    });
  });

  it('defaults restrictInternalApis to true', () => {
    const rawConfig = config.schema.validate({}, {});
    const rawCspConfig = cspConfig.schema.validate({});
    const rawPermissionsPolicyConfig = permissionsPolicyConfig.schema.validate({});
    const httpConfig = new HttpConfig(
      rawConfig,
      rawCspConfig,
      ExternalUrlConfig.DEFAULT,
      rawPermissionsPolicyConfig
    );
    expect(httpConfig.restrictInternalApis).toBe(true);
  });

  it('builds the self HTTP runtime config', () => {
    const rawConfig = config.schema.validate({ selfHttp: { target: 'local' } }, {});
    const rawCspConfig = cspConfig.schema.validate({});
    const rawPermissionsPolicyConfig = permissionsPolicyConfig.schema.validate({});
    const httpConfig = new HttpConfig(
      rawConfig,
      rawCspConfig,
      ExternalUrlConfig.DEFAULT,
      rawPermissionsPolicyConfig
    );

    expect(httpConfig.selfHttp).toEqual({
      target: 'local',
      maxRedirects: 0,
      ssl: { verificationMode: 'full', certificateAuthorities: undefined },
    });
  });

  describe('csp by build flavor', () => {
    const build = (
      csp: Record<string, unknown> = {},
      {
        serverless = false,
        http = {},
      }: { serverless?: boolean; http?: Record<string, unknown> } = {}
    ) =>
      new HttpConfig(
        config.schema.validate(http, { serverless }),
        cspConfig.schema.validate(csp, { serverless }),
        ExternalUrlConfig.DEFAULT,
        permissionsPolicyConfig.schema.validate({})
      );

    it('enforces img-src, font-src and media-src on traditional', () => {
      const { csp } = build();
      expect(csp.header).toContain(`font-src 'self' data:`);
      expect(csp.header).toContain(`img-src 'self' data: blob: https: http:`);
      expect(csp.header).toContain(`media-src 'self' blob: kibana.estccdn.com`);
    });

    it('keeps a configured csp.img_src as the only img-src allowlist on traditional', () => {
      const { csp } = build({ img_src: ['logos.example.test'] });

      expect(csp.header).toContain(`img-src 'self' logos.example.test;`);
      expect(csp.header).not.toContain('https: http:');
    });

    it('uses the csp.default_src sources for img-src on traditional when csp.img_src is not configured', () => {
      const { csp } = build({ default_src: ['assets.example.test'] });

      expect(csp.header).toContain(`default-src 'self' assets.example.test`);
      expect(csp.header).toContain(`img-src 'self' assets.example.test;`);
      expect(csp.header).not.toContain('https: http:');
    });

    it('keeps the csp.default_src sources for img-src alongside a configured CDN', () => {
      const { csp } = build(
        { default_src: ['assets.example.test'] },
        { http: { cdn: { url: 'https://cdn.example.test' } } }
      );

      expect(csp.header).toContain(`img-src 'self' assets.example.test cdn.example.test`);
    });

    const directive = (header: string, name: string) =>
      header.split('; ').find((value) => value.startsWith(`${name} `));

    it('uses a configured csp.font_src instead of the font-src defaults', () => {
      const { csp } = build({ font_src: ['fonts.example.test'] });

      expect(directive(csp.header, 'font-src')).toBe(`font-src 'self' fonts.example.test`);
      expect(directive(csp.header, 'img-src')).toBe(`img-src 'self' data: blob: https: http:`);
      expect(directive(csp.header, 'media-src')).toBe(`media-src 'self' blob: kibana.estccdn.com`);
    });

    it('uses a configured csp.media_src instead of the media-src defaults', () => {
      const { csp } = build({ media_src: ['media.example.test'] });

      expect(directive(csp.header, 'media-src')).toBe(`media-src 'self' media.example.test`);
      expect(directive(csp.header, 'font-src')).toBe(`font-src 'self' data:`);
    });

    it.each(['img_src', 'font_src', 'media_src'])(
      'does not send the directive when csp.%s is an empty list',
      (key) => {
        const { csp } = build({ [key]: [] });
        const emptied = key.replace('_', '-');

        for (const name of ['img-src', 'font-src', 'media-src']) {
          if (name === emptied) {
            expect(directive(csp.header, name)).toBeUndefined();
          } else {
            expect(directive(csp.header, name)).toBeDefined();
          }
        }
      }
    );

    it('lets images fall back to csp.default_src when csp.img_src is an empty list', () => {
      const { csp } = build({ default_src: ['assets.example.test'], img_src: [] });

      expect(directive(csp.header, 'default-src')).toBe(`default-src 'self' assets.example.test`);
      expect(directive(csp.header, 'img-src')).toBeUndefined();
    });

    it('sends only the CDN in img-src when csp.img_src is an empty list and a CDN is configured', () => {
      const { csp } = build(
        { default_src: ['assets.example.test'], img_src: [] },
        { http: { cdn: { url: 'https://cdn.example.test' } } }
      );

      expect(directive(csp.header, 'img-src')).toBe(`img-src 'self' cdn.example.test`);
    });

    it('does not enforce them on serverless', () => {
      const { csp } = build({}, { serverless: true });
      expect(csp.header).not.toContain('img-src');
      expect(csp.header).not.toContain('font-src');
      expect(csp.header).not.toContain('media-src');
    });
  });
});

describe('config deprecations', () => {
  const collect = (
    server: Record<string, unknown>,
    permissionsPolicy?: Record<string, unknown>
  ) => {
    const deprecations = config.deprecations!(configDeprecationFactory);
    const collected: DeprecatedConfigDetails[] = [];
    for (const deprecation of deprecations) {
      deprecation({ server, permissionsPolicy }, 'server', (details) => collected.push(details), {
        branch: 'main',
        version: '9.6.0',
        // The TLS deprecation reads `docLinks.server.protocol`, so an empty object throws.
        docLinks: {
          server: {
            protocol: 'https://example.com/protocol',
            permissionsPolicy: 'https://example.com/permissions-policy',
          },
        } as never,
      });
    }
    return collected;
  };

  const permissionsPolicyDeprecations = (
    server: Record<string, unknown>,
    permissionsPolicy?: Record<string, unknown>
  ) =>
    collect(server, permissionsPolicy).filter(({ configPath }) =>
      configPath?.includes('permissionsPolicy')
    );

  it('emits only the TLS warning for the default configuration', () => {
    // `config_deprecation.test.ts` asserts a single warning on a default install, so a new
    // deprecation that fires when its setting is absent would break it.
    const collected = collect({});
    expect(collected).toHaveLength(1);
    expect(collected[0].configPath).toEqual('server.protocol,server.ssl.enabled');
  });

  it('warns when the wholesale permissions policy is set', () => {
    const [deprecation] = permissionsPolicyDeprecations({
      securityResponseHeaders: { permissionsPolicy: 'camera=()' },
    });
    expect(deprecation.level).toEqual('warning');
    expect(deprecation.configPath).toEqual('server.securityResponseHeaders.permissionsPolicy');
    expect(deprecation.documentationUrl).toEqual('https://example.com/permissions-policy');
    expect(deprecation.message).toContain("replaces Kibana's entire permissions policy");
    expect(deprecation.message).toContain('will be removed in 10.0.0');
  });

  // The log shows only the message, so the lines to copy must be in it, not only in the steps.
  it('puts the settings to copy in the message for a policy string', () => {
    const [deprecation] = permissionsPolicyDeprecations({
      securityResponseHeaders: {
        permissionsPolicy: 'camera=(self "https://meet.example.com"), fullscreen=(self), usb=()',
      },
    });
    expect(deprecation.message).toContain(
      `\npermissionsPolicy.camera: ['self', 'https://meet.example.com']`
    );
    expect(deprecation.message).toContain(
      `"fullscreen" will also allow "https://play.vidyard.com"`
    );
    expect(deprecation.message).toContain(`"usb" is not supported`);
    expect(deprecation.correctiveActions?.manualSteps).toContain(
      `Add "permissionsPolicy.camera: ['self', 'https://meet.example.com']" to kibana.yml.`
    );
  });

  it('compares the reports with the configured permissionsPolicy.report_to', () => {
    const [deprecation] = permissionsPolicyDeprecations(
      { securityResponseHeaders: { permissionsPolicy: 'camera=();report-to=a' } },
      { report_to: ['violations'] }
    );
    expect(deprecation.message).toContain(`Reports sent to "a" will go to "violations" instead`);
  });

  it('falls back to general guidance when the policy cannot be read', () => {
    const [deprecation] = permissionsPolicyDeprecations({
      securityResponseHeaders: { permissionsPolicy: 'camera=(self' },
    });
    // The built-in policy is a baseline the new settings can only add to, so a stricter legacy
    // policy has no replacement, and administrators must be told before they remove it.
    expect(deprecation.message).toContain(
      'a policy stricter than the built-in policy is not supported after this setting is removed'
    );
    expect(deprecation.message).toContain('Kibana could not read this policy');
    expect(deprecation.correctiveActions?.manualSteps?.join(' ')).toContain(
      'cannot remove its sources'
    );
  });

  it('points an administrator who disabled the header at permissionsPolicy.enabled', () => {
    const [deprecation] = permissionsPolicyDeprecations({
      securityResponseHeaders: { permissionsPolicy: null },
    });
    expect(deprecation.configPath).toEqual('server.securityResponseHeaders.permissionsPolicy');
    expect(deprecation.message).toContain('Use "permissionsPolicy.enabled: false" instead');
    const steps = deprecation.correctiveActions?.manualSteps?.join(' ');
    expect(steps).toContain('"permissionsPolicy.enabled: false"');
    // Steering a `null` user to the per-directive settings would switch the header back on.
    expect(steps).not.toContain("permissionsPolicy.camera: ['self']");
  });

  it('warns when the wholesale report-only policy is set', () => {
    const [deprecation] = permissionsPolicyDeprecations(
      { securityResponseHeaders: { permissionsPolicyReportOnly: 'camera=()' } },
      { report_to: ['violations'] }
    );
    expect(deprecation.level).toEqual('warning');
    expect(deprecation.configPath).toEqual(
      'server.securityResponseHeaders.permissionsPolicyReportOnly'
    );
    expect(deprecation.documentationUrl).toEqual('https://example.com/permissions-policy');
    expect(deprecation.message).toContain('will be removed in 10.0.0');
    expect(deprecation.message).toContain('\npermissionsPolicy.report_only.camera: []');
  });

  it('tells an administrator who disabled the report-only header that removing it is enough', () => {
    const [deprecation] = permissionsPolicyDeprecations({
      securityResponseHeaders: { permissionsPolicyReportOnly: null },
    });
    const steps = deprecation.correctiveActions?.manualSteps ?? [];
    expect(steps).toHaveLength(1);
    expect(steps[0]).toContain('is not sent unless');
  });

  it('emits no permissions policy warning when neither setting is present', () => {
    expect(permissionsPolicyDeprecations({ securityResponseHeaders: {} })).toEqual([]);
  });
});
