/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import { FlagsReader } from '@kbn/dev-cli-runner';
import {
  compareKibanaSettings,
  formatKibanaSettings,
  getRequiredKibanaSettings,
} from './kibana_dev_config';
import type { RequiredKibanaSetting } from './kibana_dev_config';
import { resolveSettings } from './settings';

const REQUIRED: RequiredKibanaSetting[] = [
  { key: 'xpack.streams.canvas.enabled', value: true, reason: 'a' },
  { key: 'uiSettings.overrides.observability:streamsEnableCanvas', value: true, reason: 'b' },
  {
    key: 'xpack.streams.distributor.ssl.certificateAuthorities',
    value: '/Repo/ca.crt',
    reason: 'c',
  },
  { key: 'xpack.cloud.managed_otlp.url', value: 'http://localhost:14318', reason: 'd' },
];

const unsatisfiedKeys = (yaml: string): string[] =>
  compareKibanaSettings(REQUIRED, parse(yaml))
    .filter(({ satisfied }) => !satisfied)
    .map(({ key }) => key);

describe('compareKibanaSettings', () => {
  it('accepts dotted and nested keys alike', () => {
    const yaml = `
xpack.streams.canvas.enabled: true
uiSettings.overrides:
  observability:streamsEnableCanvas: true
xpack:
  streams.distributor.ssl.certificateAuthorities: /Repo/ca.crt
  cloud:
    managed_otlp:
      url: http://localhost:14318
`;
    expect(unsatisfiedKeys(yaml)).toEqual([]);
  });

  it('compares paths without regard to case, and accepts a list of authorities', () => {
    const yaml = `
xpack.streams.canvas.enabled: true
uiSettings.overrides.observability:streamsEnableCanvas: true
xpack.streams.distributor.ssl.certificateAuthorities: [/other/ca.crt, /repo/ca.crt]
xpack.cloud.managed_otlp.url: http://localhost:14318/
`;
    expect(unsatisfiedKeys(yaml)).toEqual([]);
  });

  it('reports settings that are absent or hold another value, with what they hold', () => {
    const statuses = compareKibanaSettings(
      REQUIRED,
      parse('xpack.streams.canvas.enabled: false\nxpack.cloud.managed_otlp.url: http://localhost:1')
    );

    expect(
      statuses.filter(({ satisfied }) => !satisfied).map(({ key, actual }) => [key, actual])
    ).toEqual([
      ['xpack.streams.canvas.enabled', false],
      ['uiSettings.overrides.observability:streamsEnableCanvas', undefined],
      ['xpack.streams.distributor.ssl.certificateAuthorities', undefined],
      ['xpack.cloud.managed_otlp.url', 'http://localhost:1'],
    ]);
  });

  it('treats a missing or empty file as nothing configured', () => {
    expect(compareKibanaSettings(REQUIRED, undefined).every(({ satisfied }) => !satisfied)).toBe(
      true
    );
  });
});

describe('compareKibanaSettings with an alternative value', () => {
  const WITH_ALTERNATIVE: RequiredKibanaSetting[] = [
    {
      key: 'xpack.streams.distributor.url',
      value: 'https://localhost:18443',
      reason: 'a',
      alternative: { value: 'http://localhost:18444', note: 'through the proxy' },
    },
  ];
  const compare = (yaml: string) => compareKibanaSettings(WITH_ALTERNATIVE, parse(yaml))[0];

  it.each([
    [
      'the required value',
      'xpack.streams.distributor.url: https://localhost:18443',
      true,
      undefined,
    ],
    [
      'the alternative value',
      'xpack.streams.distributor.url: http://localhost:18444',
      true,
      'through the proxy',
    ],
    ['another value', 'xpack.streams.distributor.url: http://localhost:1', false, undefined],
    ['no value', '', false, undefined],
  ])('reads %s', (_name, yaml, satisfied, alternativeNote) => {
    const status = compare(yaml);

    expect([status.satisfied, status.alternativeNote]).toEqual([satisfied, alternativeNote]);
  });
});

describe('getRequiredKibanaSettings', () => {
  it('accepts the recording proxy as the distributor URL, and nothing else as an alternative', () => {
    const settings = getRequiredKibanaSettings(resolveSettings(new FlagsReader({}), {}), '/key');

    expect(settings.filter(({ alternative }) => alternative).map(({ key }) => key)).toStrictEqual([
      'xpack.streams.distributor.url',
    ]);
  });
});

describe('formatKibanaSettings', () => {
  it('prints YAML that parses back to the same settings', () => {
    const printed = formatKibanaSettings(REQUIRED);

    expect(printed).toContain(`'uiSettings.overrides.observability:streamsEnableCanvas': true`);
    expect(
      compareKibanaSettings(REQUIRED, parse(printed)).every(({ satisfied }) => satisfied)
    ).toBe(true);
  });
});
