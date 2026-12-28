/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import newRelicJson from '../specs/new_relic/endpoints.json';
import qualysJson from '../specs/qualys/endpoints.json';
import {
  choiceOptionKeys,
  customHostPattern,
  defineEndpoints,
  describeOptions,
  expandServers,
  resolveServerUrl,
  sandboxFromEndpoints,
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
      expect(choiceOptionKeys(qualys)).toEqual([...Object.keys(QUALYS_HOSTS), 'CUSTOM']);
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
