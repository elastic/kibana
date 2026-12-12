/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RouteContext } from '../../types';
import { findAffectedMonitors, getAllowedHostsRefusal } from './affected_monitors';

const allowed = new Set(['api.example.com', '10.0.0.1', '::1', '2001:db8::1']);

describe('getAllowedHostsRefusal', () => {
  it.each([
    ['a bare IPv6 ICMP host', { type: 'icmp', hosts: '2001:db8::1' }],
    ['a bare IPv6 ICMP host in another spelling', { type: 'icmp', hosts: '2001:0DB8:0:0:0:0:0:1' }],
    ['a bracketed IPv6 tcp host', { type: 'tcp', hosts: '[2001:db8::1]:443' }],
  ])('lets %s on the list use the connection', (_name, monitor) => {
    expect(getAllowedHostsRefusal(monitor, allowed)).toBeUndefined();
  });

  it.each([
    ['an IPv4-mapped IPv6 tcp host', { type: 'tcp', hosts: '[::ffff:10.0.0.1]:443' }],
    ['an IPv4-mapped IPv6 ICMP host', { type: 'icmp', hosts: '::ffff:10.0.0.1' }],
    ['an IPv4-mapped IPv6 http target', { type: 'http', urls: 'https://[::ffff:10.0.0.1]/x' }],
  ])('unmaps %s like Heartbeat, so its allowed IPv4 address matches', (_name, monitor) => {
    expect(getAllowedHostsRefusal(monitor, allowed)).toBeUndefined();
  });

  it('refuses http monitors that use Kerberos, whatever their host', () => {
    expect(
      getAllowedHostsRefusal(
        { type: 'http', urls: 'https://api.example.com', kerberos: { enabled: true } },
        allowed
      )
    ).toBe('kerberos');
  });

  it('lets http monitors with Kerberos turned off use the connection', () => {
    expect(
      getAllowedHostsRefusal(
        { type: 'http', urls: 'https://api.example.com', kerberos: { enabled: false } },
        allowed
      )
    ).toBeUndefined();
  });

  it('refuses a bare IPv6 ICMP host that is not on the list', () => {
    expect(getAllowedHostsRefusal({ type: 'icmp', hosts: '2001:db8::2' }, allowed)).toBe('host');
  });

  it.each([
    ['an http monitor on an allowed host', { type: 'http', urls: 'https://API.example.com/path' }],
    ['a tcp monitor with a port', { type: 'tcp', hosts: 'api.example.com:443' }],
    ['an icmp monitor', { type: 'icmp', hosts: '10.0.0.1' }],
    ['an IPv6 target', { type: 'tcp', hosts: '[::1]:8080' }],
    [
      'a proxy on an allowed host',
      { type: 'http', urls: 'https://api.example.com', proxy_url: 'http://api.example.com:3128' },
    ],
    ['zero redirects', { type: 'http', urls: 'https://api.example.com', max_redirects: '0' }],
  ])('lets %s use the connection', (_name, monitor) => {
    expect(getAllowedHostsRefusal(monitor, allowed)).toBeUndefined();
  });

  it.each([
    ['browser monitors', { type: 'browser' }, 'monitor_type'],
    ['unknown monitor types', { type: 'api' }, 'monitor_type'],
    [
      'http redirects',
      { type: 'http', urls: 'https://api.example.com', max_redirects: '5' },
      'redirects',
    ],
    ['a different host', { type: 'http', urls: 'https://evil.example.com' }, 'host'],
    ['a different tcp host', { type: 'tcp', hosts: 'evil.example.com:443' }, 'host'],
    [
      'a proxy on another host',
      { type: 'http', urls: 'https://api.example.com', proxy_url: 'http://proxy.example.com' },
      'host',
    ],
    ['a target that is not resolved', { type: 'http', urls: 'https://${host}/x' }, 'host'],
    ['an empty target', { type: 'http', urls: '' }, 'host'],
  ])('refuses %s', (_name, monitor, reason) => {
    expect(getAllowedHostsRefusal(monitor, allowed)).toBe(reason);
  });
});

describe('findAffectedMonitors', () => {
  const savedMonitor = (name: string, attributes: Record<string, unknown>) => ({
    id: name,
    type: 'synthetics-monitor',
    attributes: { name, ...attributes },
    references: [],
  });

  const routeContext = {
    spaceId: 'default',
    syntheticsMonitorClient: { getSyntheticsParams: jest.fn().mockResolvedValue({}) },
    monitorConfigRepository: {
      findDecryptedMonitors: jest.fn().mockResolvedValue([
        savedMonitor('on-list', {
          type: 'http',
          urls: 'https://api.example.com',
          headers: { Authorization: 'vault://r7@secret/a#token' },
        }),
        savedMonitor('off-list', {
          type: 'tcp',
          hosts: 'other.example.com:443',
          username: 'vault://r7@secret/a#user',
        }),
        savedMonitor('browser', { type: 'browser', params: '{"k":"vault://r7@secret/a#k"}' }),
      ]),
    },
  } as unknown as Pick<
    RouteContext,
    'syntheticsMonitorClient' | 'monitorConfigRepository' | 'spaceId'
  >;

  it('reports no affected monitors when the allowed hosts list is empty (unrestricted)', async () => {
    const result = await findAffectedMonitors(routeContext, [
      { name: 'r7', allowedMonitorHosts: [] },
    ]);
    expect(result).toEqual({ r7: { monitors: [], total: 0 } });
  });

  it('still reports the monitors refused by a non-empty list', async () => {
    const result = await findAffectedMonitors(routeContext, [
      { name: 'r7', allowedMonitorHosts: ['api.example.com'] },
    ]);
    expect(result.r7.total).toBe(2);
    expect(result.r7.monitors).toEqual(
      expect.arrayContaining([
        { name: 'off-list', reason: 'host' },
        { name: 'browser', reason: 'monitor_type' },
      ])
    );
  });
});
