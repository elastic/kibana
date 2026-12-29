/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import newRelicJson from '../specs/new_relic/endpoints.json';
import entraJson from '../specs/microsoft_entra_id/endpoints.json';
import qualysJson from '../specs/qualys/endpoints.json';
import {
  addOption,
  combinationOptionKeys,
  customHostPattern,
  defineEndpoints,
  describeOptions,
  optionHosts,
  planOption,
  expandServers,
  hostAffixes,
  resolveServerUrl,
  sandboxFromEndpoints,
  serverUrl,
} from './resolve_endpoints';

const qualys = defineEndpoints(qualysJson);
const newRelic = defineEndpoints(newRelicJson);

const QUALYS_HOSTS = {
  US1: 'qualysapi.qualys.com',
  US2: 'qualysapi.qg2.apps.qualys.com',
  US3: 'qualysapi.qg3.apps.qualys.com',
  US4: 'qualysapi.qg4.apps.qualys.com',
  GOV1: 'qualysapi.gov1.qualys.us',
  EU1: 'qualysapi.qualys.eu',
  EU2: 'qualysapi.qg2.apps.qualys.eu',
  EU3: 'qualysapi.qg3.apps.qualys.it',
  IN1: 'qualysapi.qg1.apps.qualys.in',
  CA1: 'qualysapi.qg1.apps.qualys.ca',
  AE1: 'qualysapi.qg1.apps.qualys.ae',
  UK1: 'qualysapi.qg1.apps.qualys.co.uk',
  AU1: 'qualysapi.qg1.apps.qualys.com.au',
  KSA1: 'qualysapi.qg1.apps.qualysksa.com',
};

describe('resolve_endpoints', () => {
  describe('Qualys', () => {
    it.each(Object.entries(QUALYS_HOSTS))('resolves %s to %s', (region, host) => {
      expect(resolveServerUrl(qualys, { region })).toBe(`https://${host}`);
    });

    it('lists the platforms and the custom option last', () => {
      expect(combinationOptionKeys(qualys)).toEqual([...Object.keys(QUALYS_HOSTS), 'CUSTOM']);
    });

    it('uses the default platform when none is stored', () => {
      expect(resolveServerUrl(qualys, {})).toBe('https://qualysapi.qualys.com');
    });

    it('uses the origin of an allowed custom URL', () => {
      expect(
        resolveServerUrl(qualys, {
          region: 'CUSTOM',
          customPlatformUrl: 'https://qualysapi.acme.qualys.com/',
        })
      ).toBe('https://qualysapi.acme.qualys.com');
    });

    it.each([
      'https://evil.example',
      'https://qualys.com.evil.example',
      'https://qualys.com',
      'http://qualysapi.acme.qualys.com',
    ])('refuses the custom URL %s', (customPlatformUrl) => {
      expect(() => resolveServerUrl(qualys, { region: 'CUSTOM', customPlatformUrl })).toThrow(
        'not an allowed host'
      );
    });

    it('refuses an unknown platform', () => {
      expect(() => resolveServerUrl(qualys, { region: 'XX9' })).toThrow('not a known option');
    });

    it('matches the hosts of the private platform pattern like the old expression', () => {
      const pattern = customHostPattern(qualys);
      expect(pattern.test('qualysapi.acme.qualys.co.uk')).toBe(true);
      expect(pattern.test('API.ACME.QUALYSKSA.COM')).toBe(true);
      expect(pattern.test('qualys.com')).toBe(false);
      expect(pattern.test('qualysapi.acme.qualys.org')).toBe(false);
    });

    it('describes every platform with its host', () => {
      expect(describeOptions(qualys)).toBe(
        Object.entries(QUALYS_HOSTS)
          .map(([key, host]) => `${key} ${host}`)
          .join(', ')
      );
    });

    it('declares the 14 shared hosts as sandbox hosts and the custom URL field', () => {
      const { hosts, hostsFromConfig } = sandboxFromEndpoints(qualys);
      expect([...(hosts ?? [])].sort()).toEqual(Object.values(QUALYS_HOSTS).sort());
      expect(hostsFromConfig).toEqual(['customPlatformUrl']);
    });

    it('leaves the private server out of the expansion', () => {
      expect(expandServers(qualys).some(({ server }) => server.id === 'private')).toBe(false);
    });
  });

  describe('New Relic', () => {
    it.each([
      ['us', 'https://api.newrelic.com/graphql'],
      ['eu', 'https://api.eu.newrelic.com/graphql'],
      ['jp', 'https://api.jp.newrelic.com/graphql'],
    ])('resolves %s', (region, url) => {
      expect(resolveServerUrl(newRelic, { region })).toBe(url);
    });

    it('declares the three regional hosts as sandbox hosts', () => {
      expect(sandboxFromEndpoints(newRelic)).toEqual({
        hosts: ['api.newrelic.com', 'api.eu.newrelic.com', 'api.jp.newrelic.com'],
      });
    });
  });
});

describe('planOption', () => {
  it('infers the pod and domain of a host on a known domain', () => {
    expect(planOption(qualys, 'qualysapi.qg5.apps.qualys.co.uk')).toEqual({
      servers: ['shared'],
      values: { pod: 'qg5', domain: 'qualys.co.uk' },
    });
  });

  it('infers a host without a pod', () => {
    expect(planOption(qualys, 'qualysapi.qualys.in')).toEqual({
      servers: ['primary'],
      values: { domain: 'qualys.in' },
    });
  });

  it('leaves a host on a new domain for a person', () => {
    expect(planOption(qualys, 'qualysapi.qg1.apps.qualys.sa')).toEqual({ reason: 'new-domain' });
    expect(planOption(qualys, 'qualysapi.qualys.sa')).toEqual({ reason: 'new-domain' });
  });

  it('leaves a host that fits no template', () => {
    expect(planOption(qualys, 'api.example.org')).toEqual({ reason: 'no-template' });
  });

  it('accepts a new region label under a fixed domain', () => {
    expect(planOption(newRelic, 'api.au.newrelic.com')).toEqual({
      servers: ['regional'],
      values: { region: 'au' },
    });
  });

  it('adds an option that resolves to the host', () => {
    const plan = planOption(qualys, 'qualysapi.qg5.apps.qualys.co.uk');
    if (!('servers' in plan)) throw new Error('expected a plan');
    const next = addOption(qualys, 'UK2', plan);
    expect(resolveServerUrl(next, { region: 'UK2' })).toBe(
      'https://qualysapi.qg5.apps.qualys.co.uk'
    );
    expect(optionHosts(next).find(({ key }) => key === 'UK2')?.host).toBe(
      'qualysapi.qg5.apps.qualys.co.uk'
    );
  });
});

describe('addOption on a file that includes shared sets', () => {
  it('adds an option without merging the shared servers twice', () => {
    const entra = defineEndpoints(entraJson);
    const next = addOption(entra, 'germany', {
      servers: ['graph'],
      values: {},
    });
    expect(Object.keys(next.combinations?.options ?? {})).toContain('germany');
  });
});

describe('serverUrl', () => {
  const zendesk = defineEndpoints({
    variables: { subdomain: { label: 'Subdomain' }, org: { label: 'Org' } },
    servers: [
      { id: 'api', url: 'https://{subdomain}.zendesk.com/api/v2', purpose: 'api' },
      { id: 'org', url: 'https://api.vendor.com/orgs/{org}', purpose: 'api' },
    ],
  });

  it('fills a single label', () => {
    expect(serverUrl(zendesk, 'api', { subdomain: 'acme-1' })).toBe(
      'https://acme-1.zendesk.com/api/v2'
    );
  });

  it.each(['evil.example#', 'a.b', 'a/b', '', '-a', 'a b', 'a@b'])(
    'refuses %j as a host label',
    (value) => {
      expect(() => serverUrl(zendesk, 'api', { subdomain: value })).toThrow('not one DNS label');
    }
  );

  it('refuses a path value with a slash and a missing value', () => {
    expect(() => serverUrl(zendesk, 'org', { org: 'a/b' })).toThrow('not one path segment');
    expect(() => serverUrl(zendesk, 'api')).toThrow('needs a value');
  });

  it('adds config fields that hold a URL to the sandbox hosts', () => {
    const file = defineEndpoints({
      servers: [],
      fromConfig: [
        { field: 'apiUrl', in: 'config', kind: 'url', purpose: 'api' },
        { field: 'host', in: 'config', kind: 'host', purpose: 'api' },
      ],
    });
    expect(sandboxFromEndpoints(file)).toEqual({ hosts: [], hostsFromConfig: ['apiUrl'] });
  });
});

describe('hostAffixes', () => {
  const file = defineEndpoints({
    variables: { subdomain: { label: 'Subdomain' }, region: { label: 'Region' } },
    servers: [
      { id: 'site', url: 'https://{subdomain}.example-vendor.com/api/v2', purpose: 'api' },
      { id: 'regional', url: 'https://api.{region}.example-vendor.com', purpose: 'api' },
    ],
  });

  it('gives the text before and after a label of the host, without the path', () => {
    expect(hostAffixes(file, 'site', 'subdomain')).toEqual({
      prepend: 'https://',
      append: '.example-vendor.com',
    });
    expect(hostAffixes(file, 'regional', 'region')).toEqual({
      prepend: 'https://api.',
      append: '.example-vendor.com',
    });
  });

  it('refuses a server or a variable that is not there', () => {
    expect(() => hostAffixes(file, 'nope', 'subdomain')).toThrow('No server "nope".');
    expect(() => hostAffixes(file, 'site', 'region')).toThrow('{region} is not in the host');
  });
});
