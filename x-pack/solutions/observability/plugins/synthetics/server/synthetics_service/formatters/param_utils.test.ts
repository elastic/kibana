/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import {
  extractParamReferences,
  getParamsForSpace,
  getParamsForSpaces,
  monitorUsesGlobalParams,
  valueContainsParams,
} from './param_utils';
import { ConfigKey } from '../../../common/constants/monitor_management';
import type { SyntheticsMonitor } from '../../../common/runtime_types';
import {
  CodeEditorMode,
  MonitorTypeEnum,
  ScheduleUnit,
} from '../../../common/runtime_types/monitor_management/monitor_configs';

describe('getParamsForSpace', () => {
  it('returns the space-specific params merged with globally-shared params', () => {
    const paramsBySpace = {
      space1: { LOCAL_KEY: 'local' },
      '*': { GLOBAL_KEY: 'global' },
    };

    expect(getParamsForSpace(paramsBySpace, 'space1')).toEqual({
      LOCAL_KEY: 'local',
      GLOBAL_KEY: 'global',
    });
  });

  it('falls back to globally-shared params when the space has no dedicated bucket', () => {
    // Regression test for https://github.com/elastic/sdh-synthetics/issues/295:
    // a "Share across spaces" param only ever lands in the '*' bucket, and
    // getSyntheticsParams does not materialize a bucket for a space that has no
    // space-specific params. A direct paramsBySpace[spaceId] lookup would return
    // undefined and silently drop the shared param.
    const paramsBySpace = { '*': { GLOBAL_KEY: 'global' } };

    expect(getParamsForSpace(paramsBySpace, 'space1')).toEqual({ GLOBAL_KEY: 'global' });
  });

  it('lets globally-shared params win on key collision, matching getSyntheticsParams/formatSavedMonitors', () => {
    const paramsBySpace = {
      space1: { SHARED_KEY: 'local' },
      '*': { SHARED_KEY: 'global' },
    };

    expect(getParamsForSpace(paramsBySpace, 'space1')).toEqual({ SHARED_KEY: 'global' });
  });

  it('returns an empty object when there are no params at all', () => {
    expect(getParamsForSpace({}, 'space1')).toEqual({});
  });
});

describe('getParamsForSpaces', () => {
  it('merges params across all spaces a monitor belongs to plus globally-shared params', () => {
    const paramsBySpace = {
      default: { DEF_KEY: 'default-val' },
      space1: { S1_KEY: 'space1-val' },
      space2: { S2_KEY: 'space2-val' },
      '*': { GLOBAL_KEY: 'global-val' },
    };

    expect(getParamsForSpaces(paramsBySpace, ['default', 'space1'])).toEqual({
      DEF_KEY: 'default-val',
      S1_KEY: 'space1-val',
      GLOBAL_KEY: 'global-val',
    });
  });

  it('produces identical results regardless of spaceIds order (default yields to custom space)', () => {
    const paramsBySpace = {
      default: { SHARED: 'from-default', ONLY_DEF: 'd' },
      space1: { SHARED: 'from-space1', ONLY_S1: 's1' },
    };

    expect(getParamsForSpaces(paramsBySpace, ['default', 'space1'])).toEqual({
      SHARED: 'from-space1',
      ONLY_DEF: 'd',
      ONLY_S1: 's1',
    });
    expect(getParamsForSpaces(paramsBySpace, ['space1', 'default'])).toEqual({
      SHARED: 'from-space1',
      ONLY_DEF: 'd',
      ONLY_S1: 's1',
    });
  });

  it('resolves collisions across multiple custom spaces deterministically regardless of order', () => {
    const paramsBySpace = {
      spaceA: { COLLISION: 'from-a', A: '1' },
      spaceB: { COLLISION: 'from-b', B: '2' },
    };

    const forward = getParamsForSpaces(paramsBySpace, ['spaceA', 'spaceB']);
    const reversed = getParamsForSpaces(paramsBySpace, ['spaceB', 'spaceA']);

    expect(forward).toEqual({ COLLISION: 'from-b', A: '1', B: '2' });
    expect(reversed).toEqual(forward);
  });

  it('lets globally-shared (*) params win over all concrete spaces', () => {
    const paramsBySpace = {
      default: { KEY: 'default' },
      space1: { KEY: 'space1' },
      '*': { KEY: 'global' },
    };

    expect(getParamsForSpaces(paramsBySpace, ['default', 'space1'])).toEqual({ KEY: 'global' });
  });

  it('returns only globally-shared params for an all-spaces (*) monitor and never leaks private spaces', () => {
    const paramsBySpace = {
      default: { DEF_SECRET: 'def' },
      space1: { PRIVATE_SECRET: 'top-secret' },
      '*': { GLOBAL_KEY: 'shared' },
    };

    expect(getParamsForSpaces(paramsBySpace, ['*'])).toEqual({ GLOBAL_KEY: 'shared' });
    expect(getParamsForSpaces(paramsBySpace, ['*', 'space1'])).toEqual({ GLOBAL_KEY: 'shared' });
  });

  it('falls back to globally-shared params when spaceIds is empty or undefined', () => {
    const paramsBySpace = {
      space1: { PRIVATE: 'secret' },
      '*': { GLOBAL: 'shared' },
    };

    expect(getParamsForSpaces(paramsBySpace, [])).toEqual({ GLOBAL: 'shared' });
    expect(getParamsForSpaces(paramsBySpace, undefined)).toEqual({ GLOBAL: 'shared' });
  });

  it('handles spaces with no params bucket and deduplicates repeated spaceIds', () => {
    const paramsBySpace = {
      space1: { S1: 'v1' },
    };

    expect(getParamsForSpaces(paramsBySpace, ['default', 'space1', 'space1'])).toEqual({
      S1: 'v1',
    });
    expect(getParamsForSpaces({}, ['default', 'space1'])).toEqual({});
  });

  it('preserves own properties named __proto__ during merge', () => {
    const space1Bucket: Record<string, string> = Object.create(null);
    space1Bucket['__proto__'] = 'proto-val';
    space1Bucket.normal = 'ok';
    const paramsBySpace = { space1: space1Bucket };

    const result = getParamsForSpaces(paramsBySpace, ['default', 'space1']);

    expect(Object.prototype.hasOwnProperty.call(result, '__proto__')).toBe(true);
    expect(result['__proto__']).toBe('proto-val');
    expect(result.normal).toBe('ok');
  });
});

describe('extractParamReferences', () => {
  it('extracts single param reference', () => {
    expect(extractParamReferences('${apiKey}')).toEqual(['apiKey']);
  });

  it('extracts multiple param references', () => {
    const result = extractParamReferences('${baseUrl}/api/${version}');
    expect(result).toEqual(['baseUrl', 'version']);
  });

  it('returns empty array when no params', () => {
    expect(extractParamReferences('no params here')).toEqual([]);
  });

  it('handles params with default values', () => {
    expect(extractParamReferences('${apiKey:defaultKey}')).toEqual(['apiKey']);
  });

  it('handles params with optional syntax', () => {
    expect(extractParamReferences('${apiKey?}')).toEqual(['apiKey']);
  });

  it('returns unique param names', () => {
    const result = extractParamReferences('${baseUrl}/api/${baseUrl}/other');
    expect(result).toEqual(['baseUrl']);
  });

  it('handles dots in param names', () => {
    expect(extractParamReferences('${host.name}')).toEqual(['host.name']);
  });

  it('handles dashes in param names', () => {
    expect(extractParamReferences('${api-key}')).toEqual(['api-key']);
  });

  it('handles underscores in param names', () => {
    expect(extractParamReferences('${api_key}')).toEqual(['api_key']);
  });

  it('handles complex string with multiple params', () => {
    const result = extractParamReferences(
      'https://${user}:${password}@${host}:${port}/path?key=${apiKey}'
    );
    expect(result.sort()).toEqual(['apiKey', 'host', 'password', 'port', 'user'].sort());
  });
});

describe('valueContainsParams', () => {
  it('returns true for string with params', () => {
    expect(valueContainsParams('${apiKey}')).toBe(true);
  });

  it('returns false for string without params', () => {
    expect(valueContainsParams('no params')).toBe(false);
  });

  it('returns true for object with params in values', () => {
    expect(valueContainsParams({ url: '${baseUrl}/api' })).toBe(true);
  });

  it('returns false for object without params', () => {
    expect(valueContainsParams({ url: 'https://example.com' })).toBe(false);
  });

  it('returns true for array with params', () => {
    expect(valueContainsParams(['${item1}', 'static'])).toBe(true);
  });

  it('returns false for array without params', () => {
    expect(valueContainsParams(['item1', 'item2'])).toBe(false);
  });

  it('returns false for null', () => {
    expect(valueContainsParams(null)).toBe(false);
  });

  it('returns false for undefined', () => {
    expect(valueContainsParams(undefined)).toBe(false);
  });

  it('returns false for boolean', () => {
    expect(valueContainsParams(true)).toBe(false);
  });

  it('returns false for number', () => {
    expect(valueContainsParams(123)).toBe(false);
  });
});

describe('monitorUsesGlobalParams', () => {
  const baseMonitor: Partial<SyntheticsMonitor> = {
    [ConfigKey.NAME]: 'Test Monitor',
    [ConfigKey.MONITOR_TYPE]: MonitorTypeEnum.HTTP,
    [ConfigKey.ENABLED]: true,
    [ConfigKey.SCHEDULE]: { unit: ScheduleUnit.MINUTES, number: '5' },
    [ConfigKey.LOCATIONS]: [],
    [ConfigKey.NAMESPACE]: 'default',
  };

  it('returns true when monitor URL contains global params', () => {
    const monitor = {
      ...baseMonitor,
      [ConfigKey.URLS]: '${baseUrl}/api/health',
    } as SyntheticsMonitor;

    expect(monitorUsesGlobalParams(monitor)).toBe(true);
  });

  it('returns true when monitor has params in request headers', () => {
    const monitor = {
      ...baseMonitor,
      [ConfigKey.URLS]: 'https://example.com',
      [ConfigKey.REQUEST_HEADERS_CHECK]: { Authorization: 'Bearer ${apiToken}' },
    } as unknown as SyntheticsMonitor;

    expect(monitorUsesGlobalParams(monitor)).toBe(true);
  });

  it('returns true when monitor has params in request body', () => {
    const monitor = {
      ...baseMonitor,
      [ConfigKey.URLS]: 'https://example.com',
      [ConfigKey.REQUEST_BODY_CHECK]: {
        value: '{"key": "${secretKey}"}',
        type: CodeEditorMode.JSON,
      },
    } as SyntheticsMonitor;

    expect(monitorUsesGlobalParams(monitor)).toBe(true);
  });

  it('returns true when monitor has params in username', () => {
    const monitor = {
      ...baseMonitor,
      [ConfigKey.URLS]: 'https://example.com',
      [ConfigKey.USERNAME]: '${username}',
    } as SyntheticsMonitor;

    expect(monitorUsesGlobalParams(monitor)).toBe(true);
  });

  it('returns true when monitor has params in password', () => {
    const monitor = {
      ...baseMonitor,
      [ConfigKey.URLS]: 'https://example.com',
      [ConfigKey.PASSWORD]: '${password}',
    } as SyntheticsMonitor;

    expect(monitorUsesGlobalParams(monitor)).toBe(true);
  });

  it('returns true when monitor has params in proxy URL', () => {
    const monitor = {
      ...baseMonitor,
      [ConfigKey.URLS]: 'https://example.com',
      [ConfigKey.PROXY_URL]: '${proxyHost}:8080',
    } as SyntheticsMonitor;

    expect(monitorUsesGlobalParams(monitor)).toBe(true);
  });

  it('returns false when monitor has no global params', () => {
    const monitor = {
      ...baseMonitor,
      [ConfigKey.URLS]: 'https://example.com/api/health',
      [ConfigKey.REQUEST_HEADERS_CHECK]: { 'Content-Type': 'application/json' },
    } as unknown as SyntheticsMonitor;

    expect(monitorUsesGlobalParams(monitor)).toBe(false);
  });

  it('returns false for minimal monitor without params', () => {
    const monitor = {
      ...baseMonitor,
      [ConfigKey.URLS]: 'https://example.com',
    } as SyntheticsMonitor;

    expect(monitorUsesGlobalParams(monitor)).toBe(false);
  });

  it('ignores params in PARAMS_KEYS_TO_SKIP fields', () => {
    const monitor = {
      ...baseMonitor,
      [ConfigKey.URLS]: 'https://example.com',
      // PARAMS is in PARAMS_KEYS_TO_SKIP, so it should be ignored
      [ConfigKey.PARAMS]: '{"localParam": "${shouldBeIgnored}"}',
    } as SyntheticsMonitor;

    expect(monitorUsesGlobalParams(monitor)).toBe(false);
  });

  it('detects params inside Kerberos/NTLM despite formatter skip list', () => {
    const kerberosMonitor = {
      ...baseMonitor,
      [ConfigKey.URLS]: 'https://example.com',
      [ConfigKey.KERBEROS]: {
        enabled: true,
        auth_type: 'password',
        username: 'svc',
        password: '${kerberosPassword}',
        keytab: '',
        config_path: '/etc/krb5.conf',
        krb5_conf: '',
        realm: '',
        service_name: '',
        enable_krb5_fast: false,
      },
    } as SyntheticsMonitor;

    const ntlmMonitor = {
      ...baseMonitor,
      [ConfigKey.URLS]: 'https://example.com',
      [ConfigKey.NTLM]: {
        enabled: true,
        username: 'user',
        password: '${ntlmPassword}',
        domain: '',
        workstation: '',
      },
    } as SyntheticsMonitor;

    expect(monitorUsesGlobalParams(kerberosMonitor)).toBe(true);
    expect(monitorUsesGlobalParams(kerberosMonitor, ['kerberosPassword'])).toBe(true);
    expect(monitorUsesGlobalParams(kerberosMonitor, ['unrelated'])).toBe(false);
    expect(monitorUsesGlobalParams(ntlmMonitor, ['ntlmPassword'])).toBe(true);
  });

  it('returns true when monitor has params in hosts field (TCP/ICMP)', () => {
    const monitor = {
      ...baseMonitor,
      [ConfigKey.MONITOR_TYPE]: MonitorTypeEnum.TCP,
      [ConfigKey.HOSTS]: '${tcpHost}:443',
    } as SyntheticsMonitor;

    expect(monitorUsesGlobalParams(monitor)).toBe(true);
  });

  it('returns true when monitor has params in response body check', () => {
    const monitor = {
      ...baseMonitor,
      [ConfigKey.URLS]: 'https://example.com',
      [ConfigKey.RESPONSE_BODY_CHECK_POSITIVE]: ['${expectedResponse}'],
    } as SyntheticsMonitor;

    expect(monitorUsesGlobalParams(monitor)).toBe(true);
  });

  describe('browser monitors', () => {
    const baseBrowserMonitor: Partial<SyntheticsMonitor> = {
      [ConfigKey.NAME]: 'Browser Monitor',
      [ConfigKey.MONITOR_TYPE]: MonitorTypeEnum.BROWSER,
      [ConfigKey.ENABLED]: true,
      [ConfigKey.SCHEDULE]: { unit: ScheduleUnit.MINUTES, number: '10' },
      [ConfigKey.LOCATIONS]: [],
      [ConfigKey.NAMESPACE]: 'default',
    };

    it('always returns true for browser monitors (params accessed via JavaScript)', () => {
      const monitor = {
        ...baseBrowserMonitor,
        [ConfigKey.SOURCE_INLINE]:
          'step("test", async () => { await page.goto("https://example.com"); });',
      } as SyntheticsMonitor;

      // Browser monitors always return true because they access params via params.paramName
      // in JavaScript, which we cannot reliably detect
      expect(monitorUsesGlobalParams(monitor)).toBe(true);
    });

    it('returns true for browser monitor even without explicit param usage', () => {
      const monitor = {
        ...baseBrowserMonitor,
      } as SyntheticsMonitor;

      expect(monitorUsesGlobalParams(monitor)).toBe(true);
    });

    it('returns true for browser monitor with script using params', () => {
      const monitor = {
        ...baseBrowserMonitor,
        [ConfigKey.SOURCE_INLINE]:
          'step("test", async () => { await page.goto(params.baseUrl); });',
      } as SyntheticsMonitor;

      expect(monitorUsesGlobalParams(monitor)).toBe(true);
    });

    it('returns true for browser monitor even with modifiedParamKeys specified', () => {
      const monitor = {
        ...baseBrowserMonitor,
      } as SyntheticsMonitor;

      // Browser monitors always return true regardless of modifiedParamKeys
      expect(monitorUsesGlobalParams(monitor, ['someKey'])).toBe(true);
    });
  });

  describe('with modifiedParamKeys (granular filtering)', () => {
    it('returns true when monitor uses one of the modified params', () => {
      const monitor = {
        ...baseMonitor,
        [ConfigKey.URLS]: '${baseUrl}/api/health',
      } as SyntheticsMonitor;

      expect(monitorUsesGlobalParams(monitor, ['baseUrl', 'otherParam'])).toBe(true);
    });

    it('returns false when monitor does not use any of the modified params', () => {
      const monitor = {
        ...baseMonitor,
        [ConfigKey.URLS]: '${baseUrl}/api/health',
      } as SyntheticsMonitor;

      expect(monitorUsesGlobalParams(monitor, ['differentParam', 'anotherParam'])).toBe(false);
    });

    it('returns false when monitor has no params and modifiedParamKeys is specified', () => {
      const monitor = {
        ...baseMonitor,
        [ConfigKey.URLS]: 'https://example.com',
      } as SyntheticsMonitor;

      expect(monitorUsesGlobalParams(monitor, ['anyParam'])).toBe(false);
    });

    it('returns true when monitor uses multiple params and one matches', () => {
      const monitor = {
        ...baseMonitor,
        [ConfigKey.URLS]: '${baseUrl}/api',
        [ConfigKey.USERNAME]: '${username}',
      } as SyntheticsMonitor;

      expect(monitorUsesGlobalParams(monitor, ['username'])).toBe(true);
    });

    it('handles empty modifiedParamKeys array (falls back to any params check)', () => {
      const monitor = {
        ...baseMonitor,
        [ConfigKey.URLS]: '${baseUrl}/api',
      } as SyntheticsMonitor;

      // Empty array should behave like no modifiedParamKeys specified
      expect(monitorUsesGlobalParams(monitor, [])).toBe(true);
    });

    it('handles undefined modifiedParamKeys (falls back to any params check)', () => {
      const monitor = {
        ...baseMonitor,
        [ConfigKey.URLS]: '${baseUrl}/api',
      } as SyntheticsMonitor;

      expect(monitorUsesGlobalParams(monitor, undefined)).toBe(true);
    });
  });
});
