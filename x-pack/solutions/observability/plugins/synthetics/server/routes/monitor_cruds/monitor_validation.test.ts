/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  BrowserAdvancedFields,
  BrowserFields,
  BrowserSimpleFields,
  CommonFields,
  HTTPAdvancedFields,
  HTTPFields,
  HTTPSimpleFields,
  ICMPSimpleFields,
  KerberosConfig,
  Metadata,
  MonitorFields,
  NtlmConfig,
  TCPAdvancedFields,
  TCPFields,
  TCPSimpleFields,
  TLSFields,
} from '../../../common/runtime_types';
import {
  CodeEditorMode,
  ConfigKey,
  MonitorTypeEnum,
  FormMonitorType,
  KerberosAuthType,
  ResponseBodyIndexPolicy,
  ScheduleUnit,
  SourceType,
  TLSVersion,
  VerificationMode,
} from '../../../common/runtime_types';
import { normalizeAPIConfig, validateMonitor, validateProjectMonitor } from './monitor_validation';

describe('validateMonitor', () => {
  let testSchedule;
  let testTags: string[];
  let testCommonFields: CommonFields;
  let testMetaData: Metadata;
  let testICMPFields: ICMPSimpleFields;
  let testTCPSimpleFields: TCPSimpleFields;
  let testTCPAdvancedFields: TCPAdvancedFields;
  let testTCPFields: TCPFields;
  let testTLSFields: TLSFields;
  let testHTTPSimpleFields: HTTPSimpleFields;
  let testHTTPAdvancedFields: HTTPAdvancedFields;
  let testHTTPFields: HTTPFields;
  let testBrowserSimpleFields: BrowserSimpleFields;
  let testBrowserAdvancedFields: BrowserAdvancedFields;
  let testBrowserFields: BrowserFields;

  beforeEach(() => {
    testSchedule = { number: '5', unit: ScheduleUnit.MINUTES };
    testTags = ['tag1', 'tag2'];
    testCommonFields = {
      [ConfigKey.MONITOR_TYPE]: MonitorTypeEnum.ICMP,
      [ConfigKey.NAME]: 'test-monitor-name',
      [ConfigKey.CONFIG_ID]: 'test-monitor-id',
      [ConfigKey.MONITOR_QUERY_ID]: '',
      [ConfigKey.ENABLED]: true,
      [ConfigKey.TAGS]: testTags,
      [ConfigKey.SCHEDULE]: testSchedule,
      [ConfigKey.APM_SERVICE_NAME]: '',
      [ConfigKey.TIMEOUT]: '30',
      [ConfigKey.LOCATIONS]: [
        {
          id: 'eu-west-1',
          label: 'EU West',
          geo: {
            lat: 33.4354332,
            lon: 73.4453553,
          },
          isServiceManaged: true,
          url: 'https://test-url.com',
        },
      ],
      [ConfigKey.NAMESPACE]: 'testnamespace',
      [ConfigKey.FORM_MONITOR_TYPE]: FormMonitorType.MULTISTEP,
      [ConfigKey.MAX_ATTEMPTS]: 2,
    };
    testMetaData = {
      is_tls_enabled: false,
      script_source: {
        is_generated_script: false,
        file_name: 'test-file.name',
      },
    };

    testICMPFields = {
      ...testCommonFields,
      [ConfigKey.HOSTS]: 'test-hosts',
      [ConfigKey.WAIT]: '',
      [ConfigKey.MONITOR_TYPE]: MonitorTypeEnum.ICMP,
      [ConfigKey.FORM_MONITOR_TYPE]: FormMonitorType.ICMP,
    };

    testTLSFields = {
      [ConfigKey.TLS_CERTIFICATE_AUTHORITIES]: 't.string',
      [ConfigKey.TLS_CERTIFICATE]: 't.string',
      [ConfigKey.TLS_KEY]: 't.string',
      [ConfigKey.TLS_KEY_PASSPHRASE]: 't.string',
      [ConfigKey.TLS_VERIFICATION_MODE]: VerificationMode.CERTIFICATE,
      [ConfigKey.TLS_VERSION]: [TLSVersion.ONE_ONE, TLSVersion.ONE_TWO],
    };

    testTCPSimpleFields = {
      ...testCommonFields,
      [ConfigKey.METADATA]: testMetaData,
      [ConfigKey.HOSTS]: 'https://host1.com',
      [ConfigKey.FORM_MONITOR_TYPE]: FormMonitorType.TCP,
      [ConfigKey.PORT]: null,
    };

    testTCPAdvancedFields = {
      [ConfigKey.PROXY_URL]: 'http://proxy-url.com',
      [ConfigKey.PROXY_USE_LOCAL_RESOLVER]: false,
      [ConfigKey.RESPONSE_RECEIVE_CHECK]: '',
      [ConfigKey.REQUEST_SEND_CHECK]: '',
    };

    testTCPFields = {
      ...testTCPSimpleFields,
      ...testTCPAdvancedFields,
      ...testTLSFields,
      [ConfigKey.MONITOR_TYPE]: MonitorTypeEnum.TCP,
    };

    testHTTPSimpleFields = {
      ...testCommonFields,
      [ConfigKey.METADATA]: testMetaData,
      [ConfigKey.MAX_REDIRECTS]: '3',
      [ConfigKey.URLS]: 'https://example.com',
      [ConfigKey.FORM_MONITOR_TYPE]: FormMonitorType.HTTP,
      [ConfigKey.PORT]: null,
    };

    testHTTPAdvancedFields = {
      [ConfigKey.PASSWORD]: 'test',
      [ConfigKey.PROXY_URL]: 'http://proxy.com',
      [ConfigKey.RESPONSE_BODY_CHECK_NEGATIVE]: [],
      [ConfigKey.RESPONSE_BODY_CHECK_POSITIVE]: [],
      [ConfigKey.RESPONSE_BODY_INDEX]: ResponseBodyIndexPolicy.NEVER,
      [ConfigKey.RESPONSE_HEADERS_CHECK]: {},
      [ConfigKey.RESPONSE_HEADERS_INDEX]: true,
      [ConfigKey.RESPONSE_STATUS_CHECK]: ['200', '201'],
      [ConfigKey.REQUEST_BODY_CHECK]: { value: 'testValue', type: CodeEditorMode.JSON },
      [ConfigKey.REQUEST_HEADERS_CHECK]: {},
      [ConfigKey.REQUEST_METHOD_CHECK]: '',
      [ConfigKey.USERNAME]: 'test-username',
    };

    testHTTPFields = {
      ...testHTTPSimpleFields,
      ...testHTTPAdvancedFields,
      ...testTLSFields,
      [ConfigKey.MONITOR_TYPE]: MonitorTypeEnum.HTTP,
    };

    testBrowserSimpleFields = {
      ...testCommonFields,
      [ConfigKey.FORM_MONITOR_TYPE]: FormMonitorType.MULTISTEP,
      [ConfigKey.MONITOR_SOURCE_TYPE]: SourceType.PROJECT,
      [ConfigKey.JOURNEY_ID]: '',
      [ConfigKey.PROJECT_ID]: '',
      [ConfigKey.METADATA]: testMetaData,
      [ConfigKey.SOURCE_INLINE]: '',
      [ConfigKey.SOURCE_PROJECT_CONTENT]: '',
      [ConfigKey.PARAMS]: '',
      [ConfigKey.URLS]: null,
      [ConfigKey.PORT]: null,
    };

    testBrowserAdvancedFields = {
      [ConfigKey.SYNTHETICS_ARGS]: ['arg1', 'arg2'],
      [ConfigKey.SCREENSHOTS]: 'false',
      [ConfigKey.JOURNEY_FILTERS_MATCH]: 'false',
      [ConfigKey.JOURNEY_FILTERS_TAGS]: testTags,
      [ConfigKey.IGNORE_HTTPS_ERRORS]: false,
      [ConfigKey.CERTIFICATE_ERROR_SPKI_ALLOWLIST]: [],
      [ConfigKey.THROTTLING_CONFIG]: {
        value: {
          download: '5',
          upload: '3',
          latency: '20',
        },
        id: 'test',
        label: 'test',
      },
    };

    testBrowserFields = {
      ...testBrowserSimpleFields,
      ...testBrowserAdvancedFields,
      [ConfigKey.MONITOR_TYPE]: MonitorTypeEnum.BROWSER,
    };
  });

  describe('should invalidate', () => {
    it(`when 'type' is null or undefined`, () => {
      const testMonitor = {
        type: undefined,
        schedule: {
          unit: ScheduleUnit.MINUTES,
          number: '3',
        },
        locations: ['somewhere'],
      } as unknown as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: false,
        reason: 'Monitor type is invalid',
        details: 'Invalid value "undefined" supplied to "type"',
      });
    });

    it(`when 'type' is not an acceptable monitor type (DataStream)`, () => {
      const monitor = {
        type: 'non-HTTP',
        schedule: {
          unit: ScheduleUnit.MINUTES,
          number: '3',
        },
        locations: ['somewhere'],
      } as unknown as MonitorFields;
      const result = validateMonitor(monitor, 'default');
      expect(result).toMatchObject({
        valid: false,
        reason: 'Monitor type is invalid',
        details: 'Invalid value "non-HTTP" supplied to "type"',
      });
    });

    it(`when schedule is not valid`, () => {
      const result = validateMonitor(
        {
          ...testICMPFields,
          schedule: {
            number: '4',
            unit: ScheduleUnit.MINUTES,
          },
        } as unknown as MonitorFields,
        'default'
      );
      expect(result).toMatchObject({
        valid: false,
        reason: 'Monitor schedule is invalid',
        details:
          'Invalid schedule 4 minutes supplied to monitor configuration. Supported schedule values in minutes are 1, 2, 3, 5, 10, 15, 20, 30, 60, 120, 240',
      });
    });

    describe('cron schedules', () => {
      const privateLocation = {
        id: 'pl-1',
        label: 'Private',
        isServiceManaged: false,
        agentPolicyId: 'policy-1',
      };
      const withCron = (schedule: Record<string, unknown>, locations: unknown[]) =>
        ({
          ...testICMPFields,
          locations,
          schedule: { number: '1', unit: ScheduleUnit.MINUTES, ...schedule },
        }) as unknown as MonitorFields;

      it('when the time zone is unknown', () => {
        const result = validateMonitor(
          withCron({ cron: '0 9 * * *', timezone: 'Mars/Olympus' }, [privateLocation]),
          'default'
        );
        expect(result).toMatchObject({
          valid: false,
          reason: 'Monitor schedule is invalid',
          details: expect.stringContaining('Unknown time zone'),
        });
      });

      it('when the cron expression is invalid', () => {
        const result = validateMonitor(withCron({ cron: '0 9 * *' }, [privateLocation]), 'default');
        expect(result).toMatchObject({
          valid: false,
          reason: 'Monitor schedule is invalid',
          details: expect.stringContaining('5 fields'),
        });
      });

      it('when the expression cannot run in the time zone', () => {
        const result = validateMonitor(
          withCron({ cron: '* 9 * * *', timezone: 'Asia/Kolkata' }, [privateLocation]),
          'default'
        );
        expect(result).toMatchObject({
          valid: false,
          details: expect.stringContaining('cannot run in Asia/Kolkata'),
        });
      });

      it.each([
        ['a null cron', { cron: null }],
        ['a numeric cron', { cron: 5 }],
        ['a numeric time zone', { cron: '0 9 * * *', timezone: 5 }],
      ])('when the schedule has %s', (_, schedule) => {
        expect(validateMonitor(withCron(schedule, [privateLocation]), 'default')).toMatchObject({
          valid: false,
          details: 'schedule.cron and schedule.timezone must be strings.',
        });
      });

      it.each([
        ['cron', { cron: `${'0,'.repeat(60)}0 9 * * *` }],
        ['time zone', { cron: '0 9 * * *', timezone: 'A'.repeat(65) }],
      ])('when the %s is too long', (_, schedule) => {
        expect(validateMonitor(withCron(schedule, [privateLocation]), 'default')).toMatchObject({
          valid: false,
          reason: 'Monitor schedule is invalid',
          details:
            'schedule.cron can have at most 100 characters and schedule.timezone at most 64.',
        });
      });

      it('when a time zone is sent without a cron expression', () => {
        const result = validateMonitor(
          withCron({ timezone: 'Asia/Kolkata' }, [privateLocation]),
          'default'
        );
        expect(result).toMatchObject({
          valid: false,
          details: 'schedule.timezone can only be used together with schedule.cron.',
        });
      });

      it('when a location is Elastic managed', () => {
        const result = validateMonitor(
          withCron({ cron: '*/5 * * * *' }, [...testICMPFields.locations]),
          'default'
        );
        expect(result).toMatchObject({
          valid: false,
          details: 'Cron schedules are only supported on private locations.',
        });
      });
    });

    it(`when timeout is not valid`, () => {
      const result = validateMonitor(
        {
          ...testICMPFields,
          timeout: '3m',
        } as unknown as MonitorFields,
        'default'
      );
      expect(result).toMatchObject({
        valid: false,
        reason: 'Monitor is not a valid monitor of type icmp',
        details: 'Invalid value "3m" supplied to "timeout"',
      });
    });

    it(`when location is not valid`, () => {
      const result = validateMonitor(
        {
          ...testICMPFields,
          locations: ['invalid-location'],
        } as unknown as MonitorFields,
        'default'
      );
      expect(result).toMatchObject({
        valid: false,
        reason: 'Monitor is not a valid monitor of type icmp',
        details: 'Invalid value "invalid-location" supplied to "locations"',
      });
    });

    it('when api monitor uses Elastic managed locations', () => {
      const testMonitor = {
        ...testBrowserFields,
        [ConfigKey.MONITOR_TYPE]: MonitorTypeEnum.API,
        [ConfigKey.FORM_MONITOR_TYPE]: FormMonitorType.API,
        [ConfigKey.SOURCE_INLINE]: 'step()',
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: false,
        reason: 'API Journey monitors cannot run on Elastic managed locations',
        details:
          'API Journey monitors can only run on private locations. Remove Elastic managed locations from this monitor.',
        payload: testMonitor,
      });
    });

    it('when api monitor is created on Serverless', () => {
      const testMonitor = {
        ...testBrowserFields,
        [ConfigKey.MONITOR_TYPE]: MonitorTypeEnum.API,
        [ConfigKey.FORM_MONITOR_TYPE]: FormMonitorType.API,
        [ConfigKey.SOURCE_INLINE]: 'step()',
        [ConfigKey.LOCATIONS]: [
          {
            id: 'private-1',
            label: 'Private Location',
            geo: { lat: 0, lon: 0 },
            isServiceManaged: false,
          },
        ],
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default', true);
      expect(result).toMatchObject({
        valid: false,
        reason: 'API Journey monitors are not yet supported on Serverless',
        details: 'API Journey monitor support is not yet available on Serverless.',
        payload: testMonitor,
      });
    });

    it('when browser timeout is less than 30 seconds with private locations', () => {
      const testMonitor = {
        ...testBrowserFields,
        [ConfigKey.SOURCE_INLINE]: 'step()',
        [ConfigKey.TIMEOUT]: '29',
        [ConfigKey.LOCATIONS]: [
          {
            id: 'private-1',
            label: 'Private Location',
            geo: { lat: 0, lon: 0 },
            isServiceManaged: false,
          },
        ],
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: false,
        reason: 'Browser monitor timeout for private locations is invalid',
        details:
          'Timeout of 29 seconds is too low. Browser monitors on private locations require a minimum timeout of 30 seconds.',
        payload: testMonitor,
      });
    });
  });

  describe('should validate', () => {
    it('when browser timeout is less than 30 seconds with only public locations', () => {
      const testMonitor = {
        ...testBrowserFields,
        [ConfigKey.SOURCE_INLINE]: 'step()',
        [ConfigKey.TIMEOUT]: '10',
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: true,
        reason: '',
        details: '',
        payload: testMonitor,
      });
    });

    it('when a private location monitor has a cron schedule', () => {
      const testMonitor = {
        ...testICMPFields,
        locations: [{ id: 'pl-1', label: 'Private', isServiceManaged: false }],
        schedule: {
          number: '1',
          unit: ScheduleUnit.MINUTES,
          cron: ' 0  9 * * * ',
          unknownKey: 'dropped',
          timezone: 'Asia/Kolkata',
        },
      } as unknown as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({ valid: true });
      // The cadence is derived from the cron expression, whatever number and unit were sent.
      expect(testMonitor.schedule).toEqual({
        number: '1440',
        unit: ScheduleUnit.MINUTES,
        cron: '0 9 * * *',
        timezone: 'Asia/Kolkata',
      });
    });

    it('stores the time zone of a cron schedule as the IANA database spells it', () => {
      const testMonitor = {
        ...testICMPFields,
        locations: [{ id: 'pl-1', label: 'Private', isServiceManaged: false }],
        schedule: {
          number: '1',
          unit: ScheduleUnit.MINUTES,
          cron: '0 9 * * *',
          timezone: 'asia/KOLKATA',
        },
      } as unknown as MonitorFields;
      expect(validateMonitor(testMonitor, 'default')).toMatchObject({ valid: true });
      expect(testMonitor.schedule).toMatchObject({ timezone: 'Asia/Kolkata' });
    });

    it('when a cron schedule has no time zone it is UTC', () => {
      const testMonitor = {
        ...testICMPFields,
        locations: [{ id: 'pl-1', label: 'Private', isServiceManaged: false }],
        schedule: { number: '1', unit: ScheduleUnit.MINUTES, cron: '*/5 * * * *' },
      } as unknown as MonitorFields;
      expect(validateMonitor(testMonitor, 'default')).toMatchObject({ valid: true });
      expect(testMonitor.schedule).toMatchObject({ number: '5', timezone: 'UTC' });
    });

    it('when payload is a correct ICMP monitor', () => {
      const testMonitor = testICMPFields as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: true,
        reason: '',
        details: '',
        payload: testMonitor,
      });
    });

    it('when payload is a correct TCP monitor', () => {
      const testMonitor = testTCPFields as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: true,
        reason: '',
        details: '',
        payload: testMonitor,
      });
    });

    it('when payload is a correct HTTP monitor', () => {
      const testMonitor = testHTTPFields as MonitorFields;

      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: true,
        reason: '',
        details: '',
        payload: testMonitor,
      });
    });

    it('when payload is not a correct Browser monitor', () => {
      const testMonitor = testBrowserFields as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: false,
        details: 'source.inline.script: Script is required for browser monitor.',
        reason: 'Monitor is not a valid monitor of type browser',
        payload: testMonitor,
      });
    });

    it('when payload is not a valid Browser monitor', () => {
      const testMonitor = {
        ...testBrowserFields,
        [ConfigKey.SOURCE_INLINE]: 'journey()',
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: false,
        reason: 'Monitor is not a valid monitor of type browser',
        details:
          'source.inline.script: Monitor script is invalid. Inline scripts cannot be full journey scripts, they may only contain step definitions.',
        payload: testMonitor,
      });
    });

    it('when payload is a correct API monitor on a private location', () => {
      const testMonitor = {
        ...testBrowserFields,
        [ConfigKey.MONITOR_TYPE]: MonitorTypeEnum.API,
        [ConfigKey.FORM_MONITOR_TYPE]: FormMonitorType.API,
        [ConfigKey.SOURCE_INLINE]: 'step()',
        [ConfigKey.LOCATIONS]: [
          {
            id: 'private-1',
            label: 'Private Location',
            geo: { lat: 0, lon: 0 },
            isServiceManaged: false,
          },
        ],
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: true,
        reason: '',
        details: '',
        payload: testMonitor,
      });
    });

    it('when payload is a correct Browser monitor', () => {
      const testMonitor = {
        ...testBrowserFields,
        [ConfigKey.SOURCE_INLINE]: 'step()',
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: true,
        reason: '',
        details: '',
        payload: testMonitor,
      });
    });
  });

  describe('Vault references', () => {
    const privateLocation = { id: 'private-1', label: 'Private', isServiceManaged: false };

    it.each([
      [ConfigKey.PASSWORD, 'vault://prod@app/creds#password'],
      [ConfigKey.REQUEST_HEADERS_CHECK, { Authorization: 'Bearer vault://prod@app/creds#token' }],
      [ConfigKey.PASSWORD, 'vault://prod@app%2Fcreds#password'],
    ])('rejects a reference in %s on an Elastic managed location', (key, value) => {
      const result = validateMonitor(
        { ...testHTTPFields, [ConfigKey.USERNAME]: 'user', [key]: value } as MonitorFields,
        'default'
      );
      expect(result).toMatchObject({
        valid: false,
        reason: 'Vault references cannot be used on Elastic managed locations',
      });
    });

    it('rejects a reference when a managed location is mixed with a private one', () => {
      const result = validateMonitor(
        {
          ...testHTTPFields,
          [ConfigKey.PASSWORD]: 'vault://prod@app/creds#password',
          [ConfigKey.LOCATIONS]: [...testHTTPFields[ConfigKey.LOCATIONS], privateLocation],
        } as MonitorFields,
        'default'
      );
      expect(result.valid).toBe(false);
    });

    it('allows a reference on private locations only', () => {
      const result = validateMonitor(
        {
          ...testHTTPFields,
          [ConfigKey.PASSWORD]: 'vault://prod@app/creds#password',
          [ConfigKey.LOCATIONS]: [privateLocation],
        } as MonitorFields,
        'default'
      );
      expect(result.valid).toBe(true);
    });

    it('rejects a reference when secret connections are disabled', () => {
      const result = validateMonitor(
        {
          ...testHTTPFields,
          [ConfigKey.PASSWORD]: 'vault://prod@app/creds#password',
          [ConfigKey.LOCATIONS]: [privateLocation],
        } as MonitorFields,
        'default',
        false,
        false
      );
      expect(result).toMatchObject({
        valid: false,
        reason: 'Vault references are not available in this deployment',
      });
    });

    it('allows a monitor without references when secret connections are disabled', () => {
      const result = validateMonitor(
        { ...testHTTPFields, [ConfigKey.LOCATIONS]: [privateLocation] } as MonitorFields,
        'default',
        false,
        false
      );
      expect(result.valid).toBe(true);
    });

    it('ignores vault:// text in a browser script on a managed location', () => {
      const result = validateMonitor(
        {
          ...testBrowserFields,
          [ConfigKey.SOURCE_INLINE]: "step('x', () => page.goto('vault://prod@a#b'));",
        } as MonitorFields,
        'default'
      );
      expect(result.valid).toBe(true);
    });
  });

  describe('HTTP authentication mutual exclusivity', () => {
    const privateLocation = { id: 'private-1', label: 'Private', isServiceManaged: false };
    const KERBEROS_NTLM_PUBLIC_LOCATION_DETAILS =
      'Kerberos and NTLM authentication are only supported on private locations. Remove the Elastic managed locations from this monitor, or choose a different authentication method.';

    it('validates an HTTP monitor using only Kerberos auth', () => {
      const testMonitor = {
        ...testHTTPFields,
        [ConfigKey.USERNAME]: '',
        [ConfigKey.PASSWORD]: '',
        [ConfigKey.LOCATIONS]: [
          {
            id: 'private-1',
            label: 'Private',
            isServiceManaged: false,
          },
        ],
        [ConfigKey.KERBEROS]: {
          enabled: true,
          auth_type: 'password',
          realm: 'CORP.LOCAL',
          username: 'svc',
          password: 'secret',
          keytab: '',
          config_path: '/etc/krb5.conf',
          krb5_conf: '',
          service_name: '',
          enable_krb5_fast: false,
        },
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({ valid: true, reason: '', details: '' });
    });

    it('validates an HTTP monitor using only Kerberos with inline krb5_conf', () => {
      const testMonitor = {
        ...testHTTPFields,
        [ConfigKey.USERNAME]: '',
        [ConfigKey.PASSWORD]: '',
        [ConfigKey.LOCATIONS]: [privateLocation],
        [ConfigKey.KERBEROS]: {
          enabled: true,
          auth_type: 'password',
          realm: 'CORP.LOCAL',
          username: 'svc',
          password: 'secret',
          keytab: '',
          config_path: '',
          krb5_conf: '[libdefaults]\n  default_realm = CORP.LOCAL\n',
          service_name: '',
          enable_krb5_fast: false,
        },
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({ valid: true, reason: '', details: '' });
    });

    it('invalidates Kerberos password auth without credentials', () => {
      const testMonitor = {
        ...testHTTPFields,
        [ConfigKey.USERNAME]: '',
        [ConfigKey.PASSWORD]: '',
        [ConfigKey.LOCATIONS]: [privateLocation],
        [ConfigKey.KERBEROS]: {
          enabled: true,
          auth_type: 'password',
          realm: 'CORP.LOCAL',
          username: '',
          password: '',
          keytab: '',
          config_path: '/etc/krb5.conf',
          krb5_conf: '',
          service_name: '',
          enable_krb5_fast: false,
        },
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: false,
        reason: 'Monitor authentication configuration is invalid',
        details: 'Kerberos password authentication requires both username and password.',
      });
    });

    it('invalidates Kerberos keytab auth without a keytab path', () => {
      const testMonitor = {
        ...testHTTPFields,
        [ConfigKey.USERNAME]: '',
        [ConfigKey.PASSWORD]: '',
        [ConfigKey.LOCATIONS]: [privateLocation],
        [ConfigKey.KERBEROS]: {
          enabled: true,
          auth_type: 'keytab',
          realm: 'CORP.LOCAL',
          username: 'svc',
          password: '',
          keytab: '',
          config_path: '/etc/krb5.conf',
          krb5_conf: '',
          service_name: '',
          enable_krb5_fast: false,
        },
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: false,
        reason: 'Monitor authentication configuration is invalid',
        details: 'Kerberos keytab authentication requires both username and a keytab path.',
      });
    });

    it('invalidates Kerberos keytab auth without a username', () => {
      const testMonitor = {
        ...testHTTPFields,
        [ConfigKey.USERNAME]: '',
        [ConfigKey.PASSWORD]: '',
        [ConfigKey.LOCATIONS]: [privateLocation],
        [ConfigKey.KERBEROS]: {
          enabled: true,
          auth_type: 'keytab',
          realm: 'CORP.LOCAL',
          username: '',
          password: '',
          keytab: '/etc/krb5.keytab',
          config_path: '/etc/krb5.conf',
          krb5_conf: '',
          service_name: '',
          enable_krb5_fast: false,
        },
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: false,
        reason: 'Monitor authentication configuration is invalid',
        details: 'Kerberos keytab authentication requires both username and a keytab path.',
      });
    });

    it('invalidates Kerberos keytab auth on a public location', () => {
      const testMonitor = {
        ...testHTTPFields,
        [ConfigKey.USERNAME]: '',
        [ConfigKey.PASSWORD]: '',
        [ConfigKey.KERBEROS]: {
          enabled: true,
          auth_type: 'keytab',
          realm: 'CORP.LOCAL',
          username: 'svc',
          password: '',
          keytab: '/etc/krb5.keytab',
          config_path: '/etc/krb5.conf',
          krb5_conf: '',
          service_name: '',
          enable_krb5_fast: false,
        },
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: false,
        reason: 'Monitor authentication configuration is invalid',
        details: KERBEROS_NTLM_PUBLIC_LOCATION_DETAILS,
      });
    });

    it('invalidates Kerberos config_path on a public location', () => {
      const testMonitor = {
        ...testHTTPFields,
        [ConfigKey.USERNAME]: '',
        [ConfigKey.PASSWORD]: '',
        [ConfigKey.KERBEROS]: {
          enabled: true,
          auth_type: 'password',
          realm: 'CORP.LOCAL',
          username: 'svc',
          password: 'secret',
          keytab: '',
          config_path: '/etc/krb5.conf',
          krb5_conf: '',
          service_name: '',
          enable_krb5_fast: false,
        },
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: false,
        reason: 'Monitor authentication configuration is invalid',
        details: KERBEROS_NTLM_PUBLIC_LOCATION_DETAILS,
      });
    });

    it('validates Kerberos keytab auth on a private location', () => {
      const testMonitor = {
        ...testHTTPFields,
        [ConfigKey.USERNAME]: '',
        [ConfigKey.PASSWORD]: '',
        [ConfigKey.LOCATIONS]: [
          {
            id: 'private-1',
            label: 'Private',
            isServiceManaged: false,
          },
        ],
        [ConfigKey.KERBEROS]: {
          enabled: true,
          auth_type: 'keytab',
          realm: 'CORP.LOCAL',
          username: 'svc',
          password: '',
          keytab: '/etc/krb5.keytab',
          config_path: '/etc/krb5.conf',
          krb5_conf: '',
          service_name: '',
          enable_krb5_fast: false,
        },
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({ valid: true, reason: '', details: '' });
    });

    it('invalidates Kerberos when both config_path and krb5_conf are set', () => {
      const testMonitor = {
        ...testHTTPFields,
        [ConfigKey.USERNAME]: '',
        [ConfigKey.PASSWORD]: '',
        [ConfigKey.LOCATIONS]: [privateLocation],
        [ConfigKey.KERBEROS]: {
          enabled: true,
          auth_type: 'password',
          realm: 'CORP.LOCAL',
          username: 'svc',
          password: 'secret',
          keytab: '',
          config_path: '/etc/krb5.conf',
          krb5_conf: '[libdefaults]\n  default_realm = CORP.LOCAL\n',
          service_name: '',
          enable_krb5_fast: false,
        },
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: false,
        reason: 'Monitor authentication configuration is invalid',
        details:
          'Kerberos requires exactly one of config_path (file on the agent) or krb5_conf (inline krb5.conf body).',
      });
    });

    it('invalidates Kerberos when neither config_path nor krb5_conf is set', () => {
      const testMonitor = {
        ...testHTTPFields,
        [ConfigKey.USERNAME]: '',
        [ConfigKey.PASSWORD]: '',
        [ConfigKey.LOCATIONS]: [privateLocation],
        [ConfigKey.KERBEROS]: {
          enabled: true,
          auth_type: 'password',
          realm: 'CORP.LOCAL',
          username: 'svc',
          password: 'secret',
          keytab: '',
          config_path: '',
          krb5_conf: '',
          service_name: '',
          enable_krb5_fast: false,
        },
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: false,
        reason: 'Monitor authentication configuration is invalid',
        details:
          'Kerberos requires exactly one of config_path (file on the agent) or krb5_conf (inline krb5.conf body).',
      });
    });

    it('validates an HTTP monitor using only NTLM auth', () => {
      const testMonitor = {
        ...testHTTPFields,
        [ConfigKey.USERNAME]: '',
        [ConfigKey.PASSWORD]: '',
        [ConfigKey.LOCATIONS]: [privateLocation],
        [ConfigKey.NTLM]: {
          enabled: true,
          username: 'ntlm-user',
          password: 'ntlm-pass',
          domain: 'EXAMPLE',
          workstation: '',
        },
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({ valid: true, reason: '', details: '' });
    });

    it('invalidates NTLM auth without credentials', () => {
      const testMonitor = {
        ...testHTTPFields,
        [ConfigKey.USERNAME]: '',
        [ConfigKey.PASSWORD]: '',
        [ConfigKey.LOCATIONS]: [privateLocation],
        [ConfigKey.NTLM]: {
          enabled: true,
          username: '',
          password: '',
          domain: '',
          workstation: '',
        },
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: false,
        reason: 'Monitor authentication configuration is invalid',
        details: 'NTLM authentication requires both username and password.',
      });
    });

    it('invalidates an HTTP monitor combining basic and Kerberos auth', () => {
      const testMonitor = {
        ...testHTTPFields,
        [ConfigKey.KERBEROS]: {
          enabled: true,
          auth_type: 'password',
          realm: '',
          username: '',
          password: '',
          keytab: '',
          config_path: '/etc/krb5.conf',
          krb5_conf: '',
          service_name: '',
          enable_krb5_fast: false,
        },
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: false,
        reason: 'Monitor authentication configuration is invalid',
      });
    });

    it('invalidates an HTTP monitor combining Kerberos and NTLM auth', () => {
      const testMonitor = {
        ...testHTTPFields,
        [ConfigKey.USERNAME]: '',
        [ConfigKey.PASSWORD]: '',
        [ConfigKey.KERBEROS]: {
          enabled: true,
          auth_type: 'password',
          realm: '',
          username: '',
          password: '',
          keytab: '',
          config_path: '/etc/krb5.conf',
          krb5_conf: '',
          service_name: '',
          enable_krb5_fast: false,
        },
        [ConfigKey.NTLM]: {
          enabled: true,
          username: '',
          password: '',
          domain: '',
          workstation: '',
        },
      } as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result).toMatchObject({
        valid: false,
        reason: 'Monitor authentication configuration is invalid',
      });
    });
  });

  describe('Kerberos and NTLM on Elastic managed locations', () => {
    const publicLocation = { id: 'eu-west-1', label: 'EU West', isServiceManaged: true };
    const privateLocation = { id: 'private-1', label: 'Private', isServiceManaged: false };
    const PUBLIC_LOCATION_DETAILS =
      'Kerberos and NTLM authentication are only supported on private locations. Remove the Elastic managed locations from this monitor, or choose a different authentication method.';

    const kerberos: KerberosConfig = {
      enabled: true,
      auth_type: KerberosAuthType.PASSWORD,
      realm: 'CORP.LOCAL',
      username: 'svc',
      password: 'secret',
      keytab: '',
      config_path: '',
      krb5_conf: '[libdefaults]\n  default_realm = CORP.LOCAL\n',
      service_name: '',
      enable_krb5_fast: false,
    };
    const ntlm: NtlmConfig = {
      enabled: true,
      username: 'ntlm-user',
      password: 'ntlm-pass',
      domain: 'EXAMPLE',
      workstation: '',
    };

    const authCases: Array<[string, Partial<HTTPFields>]> = [
      ['Kerberos', { [ConfigKey.KERBEROS]: kerberos }],
      ['NTLM', { [ConfigKey.NTLM]: ntlm }],
    ];

    const buildMonitor = (
      auth: Partial<HTTPFields>,
      locations: Array<{ id: string; label: string; isServiceManaged: boolean }>
    ) =>
      ({
        ...testHTTPFields,
        [ConfigKey.USERNAME]: '',
        [ConfigKey.PASSWORD]: '',
        ...auth,
        [ConfigKey.LOCATIONS]: locations,
      }) as MonitorFields;

    it.each(authCases)('invalidates %s on a public location', (_name, auth) => {
      const result = validateMonitor(buildMonitor(auth, [publicLocation]), 'default');
      expect(result).toMatchObject({
        valid: false,
        reason: 'Monitor authentication configuration is invalid',
        details: PUBLIC_LOCATION_DETAILS,
      });
    });

    it.each(authCases)(
      'invalidates %s when a public location is mixed with a private one',
      (_name, auth) => {
        const result = validateMonitor(
          buildMonitor(auth, [privateLocation, publicLocation]),
          'default'
        );
        expect(result).toMatchObject({
          valid: false,
          reason: 'Monitor authentication configuration is invalid',
          details: PUBLIC_LOCATION_DETAILS,
        });
      }
    );

    it.each(authCases)('validates %s on private locations only', (_name, auth) => {
      const result = validateMonitor(buildMonitor(auth, [privateLocation]), 'default');
      expect(result).toMatchObject({ valid: true, reason: '', details: '' });
    });

    it('ignores disabled Kerberos and NTLM blocks on a public location', () => {
      const result = validateMonitor(
        buildMonitor(
          {
            [ConfigKey.KERBEROS]: { ...kerberos, enabled: false, realm: '' },
            [ConfigKey.NTLM]: { ...ntlm, enabled: false },
          },
          [publicLocation]
        ),
        'default'
      );
      expect(result).toMatchObject({ valid: true, reason: '', details: '' });
    });

    it.each(['', '   '])('invalidates Kerberos with the realm %j', (realm) => {
      const result = validateMonitor(
        buildMonitor({ [ConfigKey.KERBEROS]: { ...kerberos, realm } }, [privateLocation]),
        'default'
      );
      expect(result).toMatchObject({
        valid: false,
        reason: 'Monitor authentication configuration is invalid',
        details: 'Kerberos authentication requires a realm.',
      });
    });

    // Monitors saved before these checks existed must stay switchable off: the enable toggle
    // (single and bulk) revalidates the whole merged monitor.
    describe('when the monitor is disabled', () => {
      it.each(authCases)('accepts %s on a public location', (_name, auth) => {
        const monitor = buildMonitor(auth, [publicLocation]);

        expect(validateMonitor(monitor, 'default')).toMatchObject({ valid: false });
        expect(
          validateMonitor({ ...monitor, [ConfigKey.ENABLED]: false } as MonitorFields, 'default')
        ).toMatchObject({ valid: true, reason: '', details: '' });
      });

      it('accepts Kerberos with an empty realm on a private location', () => {
        const monitor = buildMonitor({ [ConfigKey.KERBEROS]: { ...kerberos, realm: '' } }, [
          privateLocation,
        ]);

        expect(validateMonitor(monitor, 'default')).toMatchObject({ valid: false });
        expect(
          validateMonitor({ ...monitor, [ConfigKey.ENABLED]: false } as MonitorFields, 'default')
        ).toMatchObject({ valid: true, reason: '', details: '' });
      });

      it('still validates the rest of the Kerberos configuration', () => {
        const result = validateMonitor(
          buildMonitor(
            {
              [ConfigKey.ENABLED]: false,
              [ConfigKey.KERBEROS]: { ...kerberos, config_path: '', krb5_conf: '' },
            },
            [privateLocation]
          ),
          'default'
        );

        expect(result).toMatchObject({
          valid: false,
          reason: 'Monitor authentication configuration is invalid',
        });
      });
    });
  });

  describe('should invalidate when incomplete properties are received', () => {
    it('for ICMP monitor', () => {
      const testMonitor = {
        ...testICMPFields,
        ...({
          [ConfigKey.HOSTS]: undefined,
        } as unknown as Partial<ICMPSimpleFields>),
      } as MonitorFields;

      const result = validateMonitor(testMonitor, 'default');

      expect(result.details).toEqual(expect.stringContaining('Invalid value'));
      expect(result.details).toEqual(expect.stringContaining(ConfigKey.HOSTS));
      expect(result).toMatchObject({
        valid: false,
        reason: `Monitor is not a valid monitor of type ${MonitorTypeEnum.ICMP}`,
        payload: testMonitor,
      });
    });

    it('for TCP monitor', () => {
      const testMonitor = {
        ...testTCPFields,
        ...({
          [ConfigKey.HOSTS]: undefined,
        } as unknown as Partial<TCPFields>),
      } as MonitorFields;

      const result = validateMonitor(testMonitor, 'default');

      expect(result.details).toEqual(
        expect.stringContaining('Invalid field "host", must be a non-empty string.')
      );
      expect(result).toMatchObject({
        valid: false,
        reason: `Monitor is not a valid monitor of type ${MonitorTypeEnum.TCP}`,
        payload: testMonitor,
      });
    });

    it('for HTTP monitor', () => {
      const testMonitor = {
        ...testHTTPFields,
        ...({
          [ConfigKey.URLS]: null,
        } as unknown as Partial<HTTPFields>),
      } as MonitorFields;

      const result = validateMonitor(testMonitor, 'default');

      expect(result.details).toEqual('Invalid field "url", must be a non-empty string.');
      expect(result).toMatchObject({
        valid: false,
        reason: `Monitor is not a valid monitor of type ${MonitorTypeEnum.HTTP}`,
        payload: testMonitor,
      });
    });

    it('for Browser monitor', () => {
      const testMonitor = {
        ...testBrowserFields,
        ...({
          [ConfigKey.SOURCE_INLINE]: undefined,
        } as unknown as Partial<BrowserFields>),
      } as MonitorFields;

      const result = validateMonitor(testMonitor, 'default');

      expect(result.details).toEqual(
        expect.stringContaining('source.inline.script: Inline script must be a non-empty string')
      );
      expect(result.details).toEqual(expect.stringContaining(ConfigKey.SOURCE_INLINE));
      expect(result).toMatchObject({
        valid: false,
        reason: `Monitor is not a valid monitor of type ${MonitorTypeEnum.BROWSER}`,
        payload: testMonitor,
      });
    });
  });

  // The following should fail when strict typing/validation is in place
  describe('should pass validation when mixed props', () => {
    it('of HTTP is provided into TCP', () => {
      const testMonitor = {
        ...testTCPFields,
        ...({
          [ConfigKey.RESPONSE_HEADERS_CHECK]: undefined,
        } as unknown as Partial<TCPFields>),
      } as MonitorFields;

      const result = validateMonitor(testMonitor, 'default');

      expect(result).toMatchObject({
        valid: true,
        reason: '',
        details: '',
        payload: testMonitor,
      });
    });
  });

  // Partial updates validate the *merged* monitor (previous + patch), not the patch alone.
  describe('merged partial-update gate', () => {
    const mergedWith = (patch: Record<string, unknown>) =>
      ({ ...testHTTPFields, ...patch }) as unknown as MonitorFields;

    it('accepts a valid partial patch on a known field', () => {
      const result = validateMonitor(mergedWith({ [ConfigKey.ENABLED]: false }), 'default');
      expect(result.valid).toBe(true);
    });

    it('rejects an out-of-range value on a known field (schedule)', () => {
      const result = validateMonitor(
        mergedWith({ [ConfigKey.SCHEDULE]: { number: '4', unit: ScheduleUnit.MINUTES } }),
        'default'
      );
      expect(result).toMatchObject({ valid: false, reason: 'Monitor schedule is invalid' });
    });

    it('rejects a wrong-typed value on a known field (timeout)', () => {
      const result = validateMonitor(mergedWith({ [ConfigKey.TIMEOUT]: '3m' }), 'default');
      expect(result).toMatchObject({
        valid: false,
        reason: `Monitor is not a valid monitor of type ${MonitorTypeEnum.HTTP}`,
      });
    });

    it('strips unknown/foreign fields rather than rejecting (io-ts t.exact)', () => {
      const result = validateMonitor(
        mergedWith({ notAMonitorField: 'nope', anotherBogusKey: 123 }),
        'default'
      );
      // foreign keys do not fail validation...
      expect(result.valid).toBe(true);
      // ...but they are dropped from what actually gets persisted.
      expect(result.decodedMonitor).toBeDefined();
      expect(result.decodedMonitor).not.toHaveProperty('notAMonitorField');
      expect(result.decodedMonitor).not.toHaveProperty('anotherBogusKey');
    });
  });

  describe('should validate payload', () => {
    it('when parsed from serialized JSON', () => {
      const testMonitor = getJsonPayload() as MonitorFields;

      const result = validateMonitor(testMonitor, 'default');

      expect(result).toMatchObject({
        valid: true,
        reason: '',
        details: '',
        payload: testMonitor,
      });
    });
    it('when parsed from serialized JSON for alert', () => {
      const testMonitor = getJsonPayload() as MonitorFields;

      const result = validateMonitor(
        {
          ...testMonitor,
          alert: {},
        },
        'default'
      );

      expect(result.valid).toBe(false);
      expect(result.reason).toBe('Invalid alert configuration');
      expect(result.details).toMatch(/status/);
    });
    it('when parsed from serialized JSON for alert invalid key', () => {
      const testMonitor = getJsonPayload() as MonitorFields;

      const result = validateMonitor(
        {
          ...testMonitor,
          alert: {
            // @ts-ignore
            invalidKey: 'invalid',
            enabled: true,
          },
        },
        'default'
      );

      expect(result.valid).toBe(false);
      expect(result.reason).toBe('Invalid alert configuration');
      expect(result.details).toMatch(/status/);
    });
  });

  describe('allowed monitor types policy', () => {
    it('validates when the type is in the allow-list', () => {
      const testMonitor = getJsonPayload() as MonitorFields;
      const result = validateMonitor(testMonitor, 'default', false, true, {
        allowedMonitorTypes: [testMonitor.type],
      });
      expect(result.valid).toBe(true);
    });

    it('invalidates when the type is not in the allow-list', () => {
      const testMonitor = getJsonPayload() as MonitorFields;
      const allowed = [
        MonitorTypeEnum.HTTP,
        MonitorTypeEnum.TCP,
        MonitorTypeEnum.ICMP,
        MonitorTypeEnum.BROWSER,
        MonitorTypeEnum.API,
      ].filter((type) => type !== testMonitor.type);
      const result = validateMonitor(testMonitor, 'default', false, true, {
        allowedMonitorTypes: allowed,
      });
      expect(result).toMatchObject({
        valid: false,
        reason: 'Monitor type is not allowed in this space',
      });
      expect(result.details).toContain(testMonitor.type);
    });

    it('treats an empty allow-list as no restriction', () => {
      const testMonitor = getJsonPayload() as MonitorFields;
      const result = validateMonitor(testMonitor, 'default', false, true, {
        allowedMonitorTypes: [],
      });
      expect(result.valid).toBe(true);
    });

    it('treats an undefined allow-list as no restriction', () => {
      const testMonitor = getJsonPayload() as MonitorFields;
      const result = validateMonitor(testMonitor, 'default');
      expect(result.valid).toBe(true);
    });
  });

  describe('minimum check interval policy', () => {
    const minutes = (number: string) => ({ number, unit: ScheduleUnit.MINUTES });

    const validateSchedule = (
      schedule: MonitorFields[ConfigKey.SCHEDULE],
      minimumCheckIntervals: Partial<Record<MonitorTypeEnum, number>>,
      previousSchedule?: MonitorFields[ConfigKey.SCHEDULE],
      previousType?: MonitorTypeEnum
    ) => {
      const testMonitor = {
        ...(getJsonPayload() as MonitorFields),
        [ConfigKey.SCHEDULE]: schedule,
      };
      return validateMonitor(testMonitor, 'default', false, true, {
        minimumCheckIntervals,
        previousMonitor: previousSchedule && {
          [ConfigKey.MONITOR_TYPE]: previousType ?? testMonitor[ConfigKey.MONITOR_TYPE],
          [ConfigKey.SCHEDULE]: previousSchedule,
        },
      });
    };
    const monitorType = (getJsonPayload() as MonitorFields)[ConfigKey.MONITOR_TYPE];

    it('rejects a schedule shorter than the minimum of the monitor type', () => {
      expect(validateSchedule(minutes('3'), { [monitorType]: 300 })).toMatchObject({
        valid: false,
        reason: 'Monitor schedule is shorter than the minimum check interval',
        details: expect.stringContaining('300 seconds'),
      });
    });

    it.each([
      ['equals the minimum', { [monitorType]: 180 }],
      ['has no minimum', { [monitorType]: 0 }],
      [
        'is only restricted for other types',
        Object.fromEntries(
          Object.values(MonitorTypeEnum)
            .filter((type) => type !== monitorType)
            .map((type) => [type, 300])
        ),
      ],
    ])('accepts a schedule that %s', (_, intervals) => {
      expect(validateSchedule(minutes('3'), intervals)).toMatchObject({ valid: true });
    });

    it('accepts an unchanged schedule that is shorter than the minimum', () => {
      expect(validateSchedule(minutes('3'), { [monitorType]: 300 }, minutes('3'))).toMatchObject({
        valid: true,
      });
    });

    it('rejects a changed schedule that is still shorter than the minimum', () => {
      expect(validateSchedule(minutes('2'), { [monitorType]: 300 }, minutes('1'))).toMatchObject({
        valid: false,
      });
    });

    it('does not keep the schedule of a different monitor type', () => {
      const otherType = Object.values(MonitorTypeEnum).find((type) => type !== monitorType);
      expect(
        validateSchedule(minutes('3'), { [monitorType]: 300 }, minutes('3'), otherType)
      ).toMatchObject({ valid: false });
    });

    it.each([
      ['is written from a space of the policy', ['default'], [], false],
      ['is shared into a space of the policy', ['marketing'], ['default', 'marketing'], false],
      ['is shared into all spaces', ['marketing'], ['*'], false],
      ['stays outside the spaces of the policy', ['marketing'], ['default', 'sales'], true],
    ])('applies the policy when a monitor %s', (_, policySpaces, monitorSpaces, valid) => {
      const testMonitor = {
        ...(getJsonPayload() as MonitorFields),
        [ConfigKey.KIBANA_SPACES]: monitorSpaces,
      };
      expect(
        validateMonitor(testMonitor, 'default', false, true, {
          spaces: policySpaces,
          minimumCheckIntervals: { [monitorType]: 3600 },
        })
      ).toMatchObject({ valid });
    });

    it.each([
      ['enters the policy', ['marketing'], ['default'], ['default', 'marketing'], false],
      [
        'enters another covered space',
        ['marketing', 'sales'],
        ['default', 'marketing'],
        ['default', 'marketing', 'sales'],
        false,
      ],
      ['widens to all spaces', ['*'], ['default'], ['*'], false],
      ['keeps its covered spaces', ['marketing'], ['default', 'marketing'], ['*'], true],
      ['keeps its all-spaces assignment', ['*'], ['*'], ['*'], true],
    ])('checks an existing monitor that %s', (_, spaces, previousSpaces, nextSpaces, valid) => {
      const previousMonitor = {
        [ConfigKey.MONITOR_TYPE]: monitorType,
        [ConfigKey.SCHEDULE]: minutes('3'),
        [ConfigKey.KIBANA_SPACES]: previousSpaces,
      };
      const monitor = {
        ...(getJsonPayload() as MonitorFields),
        [ConfigKey.SCHEDULE]: minutes('3'),
        [ConfigKey.KIBANA_SPACES]: nextSpaces,
      };

      expect(
        validateMonitor(monitor, 'default', false, true, {
          spaces,
          previousMonitor,
          minimumCheckIntervals: { [monitorType]: 300 },
        })
      ).toMatchObject(
        valid
          ? { valid }
          : { valid, reason: 'Monitor schedule is shorter than the minimum check interval' }
      );

      expect(
        validateMonitor(monitor, 'default', false, true, {
          spaces,
          previousMonitor,
          allowedMonitorTypes: Object.values(MonitorTypeEnum).filter(
            (type) => type !== monitorType
          ),
        })
      ).toMatchObject(
        valid ? { valid } : { valid, reason: 'Monitor type is not allowed in this space' }
      );
    });

    it('checks the shortest gap of a cron schedule', () => {
      const testMonitor = {
        ...(getJsonPayload() as MonitorFields),
        [ConfigKey.LOCATIONS]: [{ id: 'private', label: 'Private', isServiceManaged: false }],
        // Runs one minute apart once an hour, the stored cadence is the longest gap of 59 minutes.
        [ConfigKey.SCHEDULE]: { ...minutes('3'), cron: '0,1 * * * *', timezone: 'UTC' },
      };
      expect(
        validateMonitor(testMonitor, 'default', false, true, {
          minimumCheckIntervals: { [monitorType]: 300 },
        })
      ).toMatchObject({
        valid: false,
        reason: 'Monitor schedule is shorter than the minimum check interval',
      });
    });
  });

  describe('Project Monitor', () => {
    it(`when schedule is not valid`, () => {
      const result = validateProjectMonitor(
        {
          ...testICMPFields,
          locations: [],
        } as any,
        [],
        []
      );
      expect(result).toMatchObject({
        valid: false,
        reason: "Couldn't save or update monitor because of an invalid configuration.",
        details:
          'Invalid value "{"number":"5","unit":"m"}" supplied to "schedule" | You must add at least one location or private location to this monitor.',
      });
    });

    it(`when location is not valid`, () => {
      const result = validateProjectMonitor(
        {
          ...testICMPFields,
          locations: ['invalid-location'],
          schedule: 5,
        } as any,
        [],
        []
      );
      expect(result).toMatchObject({
        valid: false,
        reason: "Couldn't save or update monitor because of an invalid configuration.",
        details:
          'Invalid location: "invalid-location". Remove it or replace it with a valid location.',
      });
    });

    it('when api monitor uses public locations', () => {
      const result = validateProjectMonitor(
        {
          type: MonitorTypeEnum.API,
          id: 'api-1',
          name: 'API Journey',
          schedule: 5,
          locations: ['us_central'],
          content: 'apiJourney("orders", () => {})',
        },
        [
          {
            id: 'us_central',
            label: 'US Central',
            isServiceManaged: true,
            geo: { lat: 0, lon: 0 },
            url: 'https://example.com',
          },
        ],
        []
      );
      expect(result).toMatchObject({
        valid: false,
        reason: "Couldn't save or update monitor because of an invalid configuration.",
        details:
          'API Journey monitors can only run on private locations. Remove "locations" or replace them with "privateLocations".',
      });
    });

    it('when api monitor uses only private locations', () => {
      const result = validateProjectMonitor(
        {
          type: MonitorTypeEnum.API,
          id: 'api-1',
          name: 'API Journey',
          schedule: 5,
          privateLocations: ['My Private'],
          content: 'apiJourney("orders", () => {})',
        },
        [],
        [
          {
            id: 'priv-1',
            label: 'My Private',
            agentPolicyId: 'policy-1',
            isServiceManaged: false,
            spaces: ['*'],
          },
        ]
      );
      expect(result).toMatchObject({
        valid: true,
        reason: '',
        details: '',
      });
    });

    it('when api project monitor is created on Serverless', () => {
      const result = validateProjectMonitor(
        {
          type: MonitorTypeEnum.API,
          id: 'api-1',
          name: 'API Journey',
          schedule: 5,
          privateLocations: ['My Private'],
          content: 'apiJourney("orders", () => {})',
        },
        [],
        [
          {
            id: 'priv-1',
            label: 'My Private',
            agentPolicyId: 'policy-1',
            isServiceManaged: false,
            spaces: ['*'],
          },
        ],
        true
      );
      expect(result).toMatchObject({
        valid: false,
        reason: 'API Journey monitors are not yet supported on Serverless',
        details: 'API Journey monitor support is not yet available on Serverless.',
      });
    });
  });
});

describe('normalizeAPIConfig', () => {
  it('empty object', function () {
    const result = normalizeAPIConfig({} as any);

    expect(result).toEqual({
      errorMessage: 'Invalid value "undefined" supplied to "type"',
    });
  });

  it('only type', function () {
    const result = normalizeAPIConfig({ type: 'http' } as any);

    expect(result).toEqual({
      formattedConfig: {
        type: 'http',
      },
    });
  });

  it('drops the derived schedule interval instead of rejecting the save', function () {
    const result = normalizeAPIConfig({
      type: 'http',
      schedule: { number: '10', unit: 's' },
      schedule_interval_seconds: 600,
    } as any);

    expect(result).toEqual({
      formattedConfig: {
        type: 'http',
        schedule: { number: '10', unit: 's' },
      },
    });
  });

  it('urls key mappings', function () {
    expect(normalizeAPIConfig({ type: 'http', urls: 'https://www.google.com' } as any)).toEqual({
      formattedConfig: {
        urls: 'https://www.google.com',
        type: 'http',
      },
    });

    expect(normalizeAPIConfig({ type: 'http', url: 'https://www.google.com' } as any)).toEqual({
      formattedConfig: {
        urls: 'https://www.google.com',
        type: 'http',
      },
    });

    expect(normalizeAPIConfig({ type: 'browser', urls: 'https://www.google.com' } as any)).toEqual({
      errorMessage: 'Invalid monitor key(s) for browser type:  urls',
      formattedConfig: {
        type: 'browser',
      },
    });

    expect(normalizeAPIConfig({ type: 'browser', url: 'https://www.google.com' } as any)).toEqual({
      errorMessage: 'Invalid monitor key(s) for browser type:  url',
      formattedConfig: {
        type: 'browser',
      },
    });

    expect(normalizeAPIConfig({ type: 'api', urls: '' } as any)).toEqual({
      formattedConfig: {
        type: 'api',
      },
    });

    expect(normalizeAPIConfig({ type: 'api', urls: 'https://www.google.com' } as any)).toEqual({
      errorMessage: 'Invalid monitor key(s) for api type:  urls',
      formattedConfig: {
        type: 'api',
      },
    });
  });

  it('host key mapping validation', function () {
    expect(normalizeAPIConfig({ type: 'tcp', hosts: 'https://www.google.com' } as any)).toEqual({
      formattedConfig: {
        hosts: 'https://www.google.com',
        type: 'tcp',
      },
    });

    expect(normalizeAPIConfig({ type: 'tcp', host: 'https://www.google.com' } as any)).toEqual({
      formattedConfig: {
        hosts: 'https://www.google.com',
        type: 'tcp',
      },
    });

    expect(normalizeAPIConfig({ type: 'browser', hosts: 'https://www.google.com' } as any)).toEqual(
      {
        errorMessage: 'Invalid monitor key(s) for browser type:  hosts',
        formattedConfig: {
          type: 'browser',
        },
      }
    );

    expect(normalizeAPIConfig({ type: 'browser', host: 'https://www.google.com' } as any)).toEqual({
      errorMessage: 'Invalid monitor key(s) for browser type:  host',
      formattedConfig: {
        type: 'browser',
      },
    });
  });

  it('inline script mapping validation', function () {
    expect(
      normalizeAPIConfig({ type: 'tcp', inline_script: 'https://www.google.com' } as any)
    ).toEqual({
      errorMessage: 'Invalid monitor key(s) for tcp type:  inline_script',
      formattedConfig: {
        type: 'tcp',
      },
    });

    expect(
      normalizeAPIConfig({ type: 'browser', inline_script: 'https://www.google.com' } as any)
    ).toEqual({
      formattedConfig: {
        type: 'browser',
        'source.inline.script': 'https://www.google.com',
      },
    });

    expect(
      normalizeAPIConfig({ type: 'tcp', 'source.inline.script': 'https://www.google.com' } as any)
    ).toEqual({
      errorMessage: 'Invalid monitor key(s) for tcp type:  source.inline.script',
      formattedConfig: {
        type: 'tcp',
      },
    });

    expect(
      normalizeAPIConfig({
        type: 'browser',
        'source.inline.script': 'https://www.google.com',
      } as any)
    ).toEqual({
      formattedConfig: {
        type: 'browser',
        'source.inline.script': 'https://www.google.com',
      },
    });
  });

  it('params key mapping validation', function () {
    expect(normalizeAPIConfig({ type: 'browser', params: '{}' } as any)).toEqual({
      formattedConfig: {
        type: 'browser',
        params: '{}',
      },
    });
    expect(normalizeAPIConfig({ type: 'browser', params: '{d}' } as any)).toEqual({
      errorMessage:
        "Invalid params: Expected property name or '}' in JSON at position 1 (line 1 column 2)",
      formattedConfig: {
        type: 'browser',
        params: '{d}',
      },
    });
    expect(normalizeAPIConfig({ type: 'browser', params: {} } as any)).toEqual({
      formattedConfig: {
        type: 'browser',
        params: '{}',
      },
    });
    expect(normalizeAPIConfig({ type: 'browser', params: { a: [] } } as any)).toEqual({
      errorMessage: 'Invalid params: Invalid value "[]" supplied to "a"',
      formattedConfig: {
        type: 'browser',
        params: { a: [] },
      },
    });
    expect(
      normalizeAPIConfig({ type: 'browser', params: { username: 'test', pass: 'test' } } as any)
    ).toEqual({
      formattedConfig: {
        type: 'browser',
        params: '{"username":"test","pass":"test"}',
      },
    });
  });

  it.each(['[]', '["secret"]', '"secret"', '42', 'true', 'null'])(
    'rejects params that are not a JSON object: %s',
    (params) => {
      expect(normalizeAPIConfig({ type: 'browser', params } as any)).toEqual({
        errorMessage: 'Invalid params: Params must be a JSON object.',
        formattedConfig: {
          type: 'browser',
          params,
        },
      });
    }
  );

  it.each([
    [['secret']],
    [new Date('2026-01-01T00:00:00.000Z')],
    [new Set()],
    ['secret'],
    [/regex/],
  ])('rejects non-string params that are not a plain record of strings: %p', (params) => {
    expect(normalizeAPIConfig({ type: 'browser', params } as any).errorMessage).toMatch(
      /^Invalid params: /
    );
  });

  it.each([[false], [0], [null]])(
    'rejects falsy params that would silently clear stored params: %p',
    (params) => {
      expect(
        normalizeAPIConfig({ type: 'browser', params } as any, { previousParams: '{"a":"b"}' })
          .errorMessage
      ).toMatch(/^Invalid params: /);
    }
  );

  it('still treats empty string params as clearing them', () => {
    expect(
      normalizeAPIConfig({ type: 'browser', params: '' } as any, { previousParams: '{"a":"b"}' })
        .errorMessage
    ).toBeUndefined();
  });

  it('tolerates null params when there is no stored value to lose', () => {
    expect(
      normalizeAPIConfig({ type: 'browser', params: null } as any).errorMessage
    ).toBeUndefined();
  });

  it('accepts params objects with nested values', () => {
    const params = '{"retries":3,"options":{"mode":"fast"}}';
    expect(normalizeAPIConfig({ type: 'browser', params } as any)).toEqual({
      formattedConfig: {
        type: 'browser',
        params,
      },
    });
  });

  it('keeps unchanged stored params that are not a JSON object', () => {
    const params = '["secret"]';
    expect(
      normalizeAPIConfig({ type: 'browser', params } as any, { previousParams: params })
    ).toEqual({
      formattedConfig: {
        type: 'browser',
        params,
      },
    });
  });

  it('playwright_options key mapping validation', function () {
    expect(normalizeAPIConfig({ type: 'browser', playwright_options: '{}' } as any)).toEqual({
      formattedConfig: {
        type: 'browser',
        playwright_options: '{}',
      },
    });
    expect(normalizeAPIConfig({ type: 'browser', playwright_options: '{d}' } as any)).toEqual({
      errorMessage:
        "Invalid playwright_options: Expected property name or '}' in JSON at position 1 (line 1 column 2)",
      formattedConfig: {
        playwright_options: '{d}',
        type: 'browser',
      },
    });
    expect(normalizeAPIConfig({ type: 'browser', playwright_options: {} } as any)).toEqual({
      formattedConfig: {
        type: 'browser',
        playwright_options: '{}',
      },
    });
    expect(normalizeAPIConfig({ type: 'browser', playwright_options: { a: [] } } as any)).toEqual({
      formattedConfig: {
        type: 'browser',
        playwright_options: '{"a":[]}',
      },
    });
    expect(
      normalizeAPIConfig({
        type: 'browser',
        playwright_options: {
          a: {
            b: 'c',
            d: 'e',
          },
        },
      } as any)
    ).toEqual({
      formattedConfig: {
        type: 'browser',
        playwright_options: '{"a":{"b":"c","d":"e"}}',
      },
    });
    expect(
      normalizeAPIConfig({
        type: 'browser',
        playwright_options: { username: 'test', pass: 'test' },
      } as any)
    ).toEqual({
      formattedConfig: {
        type: 'browser',
        playwright_options: '{"username":"test","pass":"test"}',
      },
    });
  });

  it('ssl key normalization', function () {
    expect(
      normalizeAPIConfig({
        type: 'http',
        ssl: {
          key: '',
          certificate: '',
          verification_mode: 'full',
          supported_protocols: ['TLSv1.1', 'TLSv1.2', 'TLSv1.3'],
        },
      } as any)
    ).toEqual({
      formattedConfig: {
        __ui: {
          is_tls_enabled: true,
        },
        type: 'http',
        'ssl.certificate': '',
        'ssl.key': '',
        'ssl.supported_protocols': ['TLSv1.1', 'TLSv1.2', 'TLSv1.3'],
        'ssl.verification_mode': 'full',
      },
    });
    expect(
      normalizeAPIConfig({
        type: 'http',
        __ui: { is_tls_enabled: false },
        ssl: {
          key: '',
          certificate: '',
          verification_mode: 'full',
          supported_protocols: ['TLSv1.1', 'TLSv1.2', 'TLSv1.3'],
        },
      } as any)
    ).toEqual({
      formattedConfig: {
        __ui: { is_tls_enabled: false },
        type: 'http',
        'ssl.certificate': '',
        'ssl.key': '',
        'ssl.supported_protocols': ['TLSv1.1', 'TLSv1.2', 'TLSv1.3'],
        'ssl.verification_mode': 'full',
      },
    });
  });
});

function getJsonPayload() {
  const json =
    '{' +
    '  "type": "http",' +
    '  "enabled": true, ' +
    '  "tags": [' +
    '    "tag1",' +
    '    "tag2"' +
    '  ],' +
    '  "schedule": {' +
    '    "number": "5",' +
    '    "unit": "m"' +
    '  },' +
    '  "service.name": "",' +
    '  "timeout": "30",' +
    '  "__ui": {' +
    '    "is_tls_enabled": false,' +
    '    "script_source": {' +
    '      "is_generated_script": false,' +
    '      "file_name": "test-file.name"' +
    '    }' +
    '  },' +
    '  "max_redirects": "3",' +
    '  "max_attempts": 2,' +
    '  "password": "test",' +
    '  "urls": "https://nextjs-test-synthetics.vercel.app/api/users",' +
    '  "proxy_url": "http://proxy.com",' +
    '  "check.response.body.negative": [],' +
    '  "check.response.body.positive": [],' +
    '  "response.include_body": "never",' +
    '  "check.response.headers": {},' +
    '  "response.include_headers": true,' +
    '  "form_monitor_type": "http",' +
    '  "check.response.status": [' +
    '    "200",' +
    '    "201"' +
    '  ],' +
    '  "check.request.body": {' +
    '    "value": "testValue",' +
    '    "type": "json"' +
    '  },' +
    '  "check.request.headers": {},' +
    '  "check.request.method": "",' +
    '  "username": "test-username",' +
    '  "ssl.certificate_authorities": "t.string",' +
    '  "ssl.certificate": "t.string",' +
    '  "ssl.key": "t.string",' +
    '  "ssl.key_passphrase": "t.string",' +
    '  "ssl.verification_mode": "certificate",' +
    '  "ssl.supported_protocols": [' +
    '    "TLSv1.1",' +
    '    "TLSv1.2"' +
    '  ],' +
    '  "name": "test-monitor-name",' +
    '  "config_id": "test-monitor-id",' +
    '  "id": "test-id",' +
    '  "namespace": "testnamespace",' +
    '  "locations": [{' +
    '    "id": "eu-west-01",' +
    '    "label": "Europe West",' +
    '    "geo": {' +
    '      "lat": 33.2343132435,' +
    '      "lon": 73.2342343434' +
    '    },' +
    '    "url": "https://example-url.com",' +
    '    "isServiceManaged": true' +
    '  }],' +
    '  "url.port": null' +
    '}';

  return JSON.parse(json);
}
