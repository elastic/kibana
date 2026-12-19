/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mapSavedObjectToMonitor, mergeSourceMonitor } from './saved_object_to_monitor';
import type { EncryptedSyntheticsMonitor, MonitorFields } from '../../../../common/runtime_types';
import { ConfigKey } from '../../../../common/runtime_types';

describe('mergeSourceMonitor', () => {
  it('should merge keys', function () {
    const newData = {
      name: 'new-name',
      tags: ['a', 'b', 'c'],
    };
    const result = mergeSourceMonitor({ ...testMonitor }, newData as any);
    expect(result).toEqual({
      ...testMonitor,
      ...newData,
    });
  });

  it('should merge alert keys', () => {
    const result = mergeSourceMonitor({ ...testMonitor }, {
      alert: {
        status: {
          enabled: false,
        },
      },
    } as any);
    expect(result.alert).toEqual({
      status: {
        enabled: false,
      },
      tls: {
        enabled: true,
      },
    });
  });

  it('should merge locations keys', () => {
    const result = mergeSourceMonitor({ ...testMonitor }, {
      locations: [
        {
          geo: {
            lon: -95.86,
            lat: 41.25,
          },
          isServiceManaged: true,
          id: 'us_central_qa',
          label: 'North America - US Central',
        },
      ],
    } as any);
    expect(result.locations).toEqual([
      {
        geo: {
          lon: -95.86,
          lat: 41.25,
        },
        isServiceManaged: true,
        id: 'us_central_qa',
        label: 'North America - US Central',
      },
    ]);
  });

  it('should deep-merge partial NTLM updates without wiping sibling fields', () => {
    const previous = {
      ...testMonitor,
      [ConfigKey.NTLM]: {
        enabled: true,
        username: 'svc-monitor',
        password: 'old-password',
        domain: 'EXAMPLE',
        workstation: 'MONITOR',
      },
    } as EncryptedSyntheticsMonitor;

    const result = mergeSourceMonitor(previous, {
      [ConfigKey.NTLM]: { password: 'new-password' },
    } as unknown as EncryptedSyntheticsMonitor) as MonitorFields;

    expect(result[ConfigKey.NTLM]).toEqual({
      enabled: true,
      username: 'svc-monitor',
      password: 'new-password',
      domain: 'EXAMPLE',
      workstation: 'MONITOR',
    });
  });

  it('should deep-merge partial Kerberos updates without wiping sibling fields', () => {
    const previous = {
      ...testMonitor,
      [ConfigKey.KERBEROS]: {
        enabled: true,
        auth_type: 'password',
        username: 'svc',
        password: 'old-secret',
        keytab: '',
        config_path: '/etc/krb5.conf',
        krb5_conf: '',
        realm: 'CORP.LOCAL',
        service_name: '',
        enable_krb5_fast: false,
      },
    } as EncryptedSyntheticsMonitor;

    const result = mergeSourceMonitor(previous, {
      [ConfigKey.KERBEROS]: { password: 'new-secret' },
    } as unknown as EncryptedSyntheticsMonitor) as MonitorFields;

    expect(result[ConfigKey.KERBEROS]).toEqual({
      enabled: true,
      auth_type: 'password',
      username: 'svc',
      password: 'new-secret',
      keytab: '',
      config_path: '/etc/krb5.conf',
      krb5_conf: '',
      realm: 'CORP.LOCAL',
      service_name: '',
      enable_krb5_fast: false,
    });
  });

  it('clears Kerberos/NTLM when the patch sets the block to null', () => {
    const previous = {
      ...testMonitor,
      [ConfigKey.NTLM]: {
        enabled: true,
        username: 'svc-monitor',
        password: 'old-password',
        domain: 'EXAMPLE',
        workstation: 'MONITOR',
      },
    } as EncryptedSyntheticsMonitor;

    const result = mergeSourceMonitor(previous, {
      [ConfigKey.NTLM]: null,
    } as unknown as EncryptedSyntheticsMonitor) as MonitorFields;

    expect(result[ConfigKey.NTLM]).toBeNull();
  });

  it.each([true, false])(
    'keeps cron activation times internal to storage (internal=%s)',
    (internal) => {
      const schedule = { ...testMonitor.schedule, cron: '*/3 * * * *', timezone: 'UTC' };
      const stored = { ...schedule, startedAtByLocation: { loc: '2026-03-01T09:00:00Z' } };
      const result = mapSavedObjectToMonitor({
        monitor: {
          id: 'm',
          type: 'synthetics-monitor',
          references: [],
          attributes: { ...testMonitor, schedule: stored },
        },
        internal,
      });
      expect(result.schedule).toEqual(schedule);
      expect(stored.startedAtByLocation).toBeDefined();
    }
  );

  it('omits the derived schedule interval from the monitor response', () => {
    const result = mapSavedObjectToMonitor({
      monitor: {
        attributes: { ...testMonitor, schedule_interval_seconds: 180 },
      } as any,
    });

    expect(result).not.toHaveProperty('schedule_interval_seconds');
  });

  it('should not omit null or undefined values', () => {
    const result = mapSavedObjectToMonitor({ monitor: { attributes: testMonitor } } as any);

    expect(result).toEqual({
      __ui: {
        is_tls_enabled: false,
      },
      alert: {
        status: {
          enabled: true,
        },
        tls: {
          enabled: true,
        },
      },
      'check.request.method': 'GET',
      'check.response.status': ['404'],
      config_id: 'ae88f0aa-9c7d-4a5f-96dc-89d65a0ca947',
      custom_heartbeat_id: 'todos-lightweight-test-projects-default',
      enabled: true,
      id: 'todos-lightweight-test-projects-default',
      ipv4: true,
      ipv6: true,
      locations: [
        {
          geo: {
            lat: 41.25,
            lon: -95.86,
          },
          id: 'us_central',
          isServiceManaged: true,
          label: 'North America - US Central',
        },
      ],
      max_attempts: 2,
      max_redirects: '0',
      mode: 'any',
      name: 'Todos Lightweight',
      namespace: 'default',
      origin: 'project',
      original_space: 'default',
      project_id: 'test-projects',
      'response.include_body': 'on_error',
      'response.include_body_max_bytes': '1024',
      'response.include_headers': true,
      retest_on_failure: true,
      revision: 21,
      schedule: {
        number: '3',
        unit: 'm',
      },
      'ssl.key': 'test-key',
      'ssl.supported_protocols': ['TLSv1.1', 'TLSv1.2', 'TLSv1.3'],
      'ssl.verification_mode': 'full',
      timeout: '16',
      type: 'http',
      url: '${devUrl}',
    });
  });

  it('should not omit null or undefined values with ui', () => {
    const result = mapSavedObjectToMonitor({
      monitor: { attributes: { ...testMonitor } },
      internal: true,
    } as any);

    expect(result).toEqual({
      __ui: {
        is_tls_enabled: false,
      },
      alert: {
        status: {
          enabled: true,
        },
        tls: {
          enabled: true,
        },
      },
      'check.request.method': 'GET',
      'check.response.status': ['404'],
      config_id: 'ae88f0aa-9c7d-4a5f-96dc-89d65a0ca947',
      custom_heartbeat_id: 'todos-lightweight-test-projects-default',
      enabled: true,
      id: 'todos-lightweight-test-projects-default',
      ipv4: true,
      ipv6: true,
      locations: [
        {
          geo: {
            lat: 41.25,
            lon: -95.86,
          },
          id: 'us_central',
          isServiceManaged: true,
          label: 'North America - US Central',
        },
      ],
      max_redirects: '0',
      mode: 'any',
      name: 'Todos Lightweight',
      namespace: 'default',
      original_space: 'default',
      project_id: 'test-projects',
      proxy_url: '',
      revision: 21,
      schedule: {
        number: '3',
        unit: 'm',
      },
      'service.name': '',
      'ssl.certificate': '',
      'ssl.certificate_authorities': '',
      'ssl.key': 'test-key',
      'ssl.supported_protocols': ['TLSv1.1', 'TLSv1.2', 'TLSv1.3'],
      'ssl.verification_mode': 'full',
      'response.include_body': 'on_error',
      'response.include_body_max_bytes': '1024',
      'response.include_headers': true,
      tags: [],
      timeout: '16',
      type: 'http',
      'url.port': null,
      form_monitor_type: 'http',
      hash: 'f4b6u3Q/PMK5KzEtPeMNzXJBA46rt+yilohaAoqMzqk=',
      journey_id: 'todos-lightweight',
      max_attempts: 2,
      origin: 'project',
      urls: '${devUrl}',
    });
  });
});

const testMonitor = {
  type: 'http',
  form_monitor_type: 'http',
  enabled: true,
  alert: {
    status: {
      enabled: true,
    },
    tls: {
      enabled: true,
    },
  },
  schedule: {
    number: '3',
    unit: 'm',
  },
  'service.name': '',
  config_id: 'ae88f0aa-9c7d-4a5f-96dc-89d65a0ca947',
  tags: [],
  timeout: '16',
  name: 'Todos Lightweight',
  locations: [
    {
      geo: {
        lon: -95.86,
        lat: 41.25,
      },
      isServiceManaged: true,
      id: 'us_central',
      label: 'North America - US Central',
    },
  ],
  namespace: 'default',
  origin: 'project',
  journey_id: 'todos-lightweight',
  hash: 'f4b6u3Q/PMK5KzEtPeMNzXJBA46rt+yilohaAoqMzqk=',
  id: 'todos-lightweight-test-projects-default',
  __ui: {
    is_tls_enabled: false,
  },
  urls: '${devUrl}',
  max_redirects: '0',
  max_attempts: 2,
  'url.port': null,
  proxy_url: '',
  'response.include_body': 'on_error',
  'response.include_headers': true,
  'check.response.status': ['404'],
  'check.request.method': 'GET',
  mode: 'any',
  'response.include_body_max_bytes': '1024',
  ipv4: true,
  ipv6: true,
  'ssl.certificate_authorities': '',
  'ssl.key': 'test-key',
  'ssl.certificate': '',
  'ssl.verification_mode': 'full',
  'ssl.supported_protocols': ['TLSv1.1', 'TLSv1.2', 'TLSv1.3'],
  project_id: 'test-projects',
  original_space: 'default',
  custom_heartbeat_id: 'todos-lightweight-test-projects-default',
  revision: 21,
  created_at: '2023-06-15T10:00:09.650Z',
  updated_at: '2023-07-11T16:55:45.976Z',
} as EncryptedSyntheticsMonitor;
