/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { checkOasSnapshot } from './check_oas_snapshot.ts';
import { prBaseSteps } from './pull_request_base.ts';
import { storybooks } from './storybooks.ts';
import { stepByKey } from '../helpers.ts';

const envOf = (key: string, ...options: Parameters<typeof prBaseSteps>) =>
  stepByKey(prBaseSteps(...options), key).env ?? {};

describe('prBaseSteps options', () => {
  const gated = ['quick_checks', 'checks', 'linting', 'linting_with_types', 'check_types'];

  it('gates the static checks, restores the type archive and selects Scout tests by default', () => {
    gated.forEach((key) => expect(envOf(key).CHECK_GATE).toBe('true'));
    expect(envOf('check_types').RESTORE_ARCHIVE).toBe('true');
    expect(envOf('build_scout_tests').SELECTIVE_TESTING_ENABLED).toBe('true');
  });

  it('leaves the static checks ungated with gate: false', () => {
    gated.forEach((key) => expect(envOf(key, { gate: false })).not.toHaveProperty('CHECK_GATE'));
    expect(envOf('check_types', { gate: false })).toEqual({
      RESTORE_ARCHIVE: 'true',
      UPLOAD_ARCHIVE: 'true',
    });
  });

  it('keeps only UPLOAD_ARCHIVE on Check Types with restoreTypeArchive: false', () => {
    expect(envOf('check_types', { restoreTypeArchive: false })).toEqual({
      CHECK_GATE: 'true',
      UPLOAD_ARCHIVE: 'true',
    });
  });

  it('drops SELECTIVE_TESTING_ENABLED with selectiveTesting: false', () => {
    expect(envOf('build_scout_tests', { selectiveTesting: false })).not.toHaveProperty(
      'SELECTIVE_TESTING_ENABLED'
    );
  });
});

describe('checkOasSnapshot', () => {
  it('is a gate by default and not with gate: false', () => {
    expect(stepByKey(checkOasSnapshot(), 'check_oas_snapshot').env).toEqual({ CHECK_GATE: 'true' });
    expect(stepByKey(checkOasSnapshot({ gate: false }), 'check_oas_snapshot').env).toBeUndefined();
  });
});

describe('storybooks', () => {
  it('has no dependencies and an 80 minute timeout by default', () => {
    const step = stepByKey(storybooks(), 'storybooks');

    expect(step.depends_on).toBeUndefined();
    expect(step.timeout_in_minutes).toBe(80);
  });

  it('takes dependencies and a timeout', () => {
    const step = stepByKey(
      storybooks({ dependsOn: ['build'], timeoutInMinutes: 60 }),
      'storybooks'
    );

    expect(step.depends_on).toEqual(['build']);
    expect(step.timeout_in_minutes).toBe(60);
  });
});

describe('stepByKey', () => {
  it('throws for a key no step has', () => {
    expect(() => stepByKey(storybooks(), 'missing')).toThrow('no step with key "missing"');
  });
});
