/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LineCounter, parseDocument } from 'yaml';
import { DEPRECATED_SETTINGS_TIMEZONE_MESSAGE } from '@kbn/workflows';
import { validateIgnoredTimezoneSetting } from './validate_ignored_timezone_setting';

const run = (yaml: string) => {
  const lineCounter = new LineCounter();
  const yamlDocument = parseDocument(yaml, { lineCounter });
  return validateIgnoredTimezoneSetting(yamlDocument, lineCounter);
};

const buildYaml = (settingsLines: string[]) =>
  [
    "version: '1'",
    'name: timezone-setting',
    'enabled: true',
    ...settingsLines,
    'triggers:',
    '  - type: manual',
    'steps:',
    '  - name: hello',
    '    type: console',
    '    with:',
    '      message: hi',
  ].join('\n');

describe('validateIgnoredTimezoneSetting', () => {
  it('marks the settings.timezone key', () => {
    const results = run(buildYaml(['settings:', '  timeout: 5m', '  timezone: Europe/Rome']));

    expect(results).toEqual([
      expect.objectContaining({
        owner: 'deprecated-step-validation',
        ruleId: 'ignoredTimezoneSetting',
        severity: 'warning',
        message: DEPRECATED_SETTINGS_TIMEZONE_MESSAGE,
        startLineNumber: 6,
        startColumn: 3,
        endLineNumber: 6,
        endColumn: 11,
      }),
    ]);
  });

  it('returns no warnings when settings.timezone is absent', () => {
    expect(run(buildYaml(['settings:', '  timeout: 5m']))).toEqual([]);
  });

  it('returns no warnings when there is no settings block', () => {
    expect(run(buildYaml([]))).toEqual([]);
  });

  it('ignores a timezone key outside the workflow settings', () => {
    const yaml = [
      "version: '1'",
      'name: rrule-timezone',
      'enabled: true',
      'triggers:',
      '  - type: scheduled',
      '    with:',
      '      rrule:',
      '        freq: DAILY',
      '        interval: 1',
      '        tzid: Europe/Rome',
      'steps:',
      '  - name: hello',
      '    type: console',
      '    with:',
      '      message: hi',
      '      timezone: Europe/Rome',
    ].join('\n');

    expect(run(yaml)).toEqual([]);
  });

  it('does not throw when settings is not a map', () => {
    expect(run(buildYaml(['settings: null']))).toEqual([]);
  });
});
