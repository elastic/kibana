/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getPrototypeErrorMenu } from './prototype_error_menu';
import {
  SIMULATED_ERRORS,
  isSimulatedError,
  type SimulatedErrorId,
} from './prototype_error_states';

const ERROR_IDS = Object.keys(SIMULATED_ERRORS) as SimulatedErrorId[];

describe('simulated error catalogue', () => {
  it.each(ERROR_IDS)('describes the %s error with a title and an Elasticsearch error', (id) => {
    const { title, esError } = SIMULATED_ERRORS[id].getContent('csv');

    expect(title).not.toBe('');
    expect(esError.type).toMatch(/^[a-z_]+_exception$/);
    expect(esError.status).toBeGreaterThanOrEqual(400);
    expect(esError.reason).not.toBe('');
  });

  it('only offers links to the step that fixes the error, not a retry', () => {
    expect(
      Object.fromEntries(
        ERROR_IDS.map((id) => [id, SIMULATED_ERRORS[id].getContent('csv').actions])
      )
    ).toEqual({
      no_data: ['check_dataset_path'],
      access_denied: ['edit_data_source'],
      unreachable: ['edit_data_source'],
      parse_error: ['review_file_settings'],
      unknown: [],
    });
  });

  it('returns the errors the way Elasticsearch does when it queries the external dataset', () => {
    const esErrors = Object.fromEntries(
      ERROR_IDS.map((id) => [id, SIMULATED_ERRORS[id].getContent('csv').esError])
    );

    expect(esErrors.no_data).toEqual({
      status: 400,
      type: 'verification_exception',
      reason: 'Found 1 problem\nline 1:6: Unknown index [s3://acme-logs/web/*.csv]',
    });
    expect(esErrors.access_denied).toMatchObject({ status: 403, type: 'security_exception' });
    expect(esErrors.access_denied.reason).toContain('Status Code: 403; Error Code: AccessDenied');
    expect(esErrors.unreachable).toMatchObject({ status: 500, type: 'sdk_client_exception' });
    expect(esErrors.unreachable.reason).toContain('failed: connect timed out');
    expect(esErrors.parse_error).toMatchObject({
      status: 400,
      type: 'illegal_argument_exception',
    });
    expect(esErrors.unknown).toMatchObject({ status: 500, type: 'illegal_state_exception' });
  });

  it.each([
    ['csv', 'line 4 has 7 fields but the header has 6'],
    ['tsv', 'line 4 has 7 fields but the header has 6'],
    ['ndjson', 'at line 12: Unexpected character'],
    ['parquet', 'is not a Parquet file. Expected magic number at tail'],
    ['', 'line 4 has 7 fields but the header has 6'],
  ])('describes a parse failure of the %s format', (format, text) => {
    const { esError } = SIMULATED_ERRORS.parse_error.getContent(format);

    expect(esError.reason).toContain(text);
  });

  it('names the format in the path of the no data error', () => {
    const { no_data: noData } = SIMULATED_ERRORS;

    expect(noData.getContent('parquet').esError.reason).toContain('/web/*.parquet]');
    expect(noData.getContent('').esError.reason).toContain('/web/*]');
  });

  it('only gives no data and access denied a neutral look', () => {
    expect(ERROR_IDS.filter((id) => !SIMULATED_ERRORS[id].isDanger)).toEqual([
      'no_data',
      'access_denied',
    ]);
  });

  it('names the format in the parse error and falls back to a generic name', () => {
    const { parse_error: parseError } = SIMULATED_ERRORS;

    expect(parseError.getContent('parquet').title).toContain('Parquet');
    expect(parseError.getContent('').title).toContain('the selected format');
  });

  it('treats everything but none as a simulated error', () => {
    expect(isSimulatedError('none')).toBe(false);
    expect(ERROR_IDS.every(isSimulatedError)).toBe(true);
  });
});

describe('getPrototypeErrorMenu', () => {
  it('lists every scenario and marks the selected one with a check', () => {
    const onScenarioChange = jest.fn();
    const { items } = getPrototypeErrorMenu({ scenario: 'access_denied', onScenarioChange });

    const [menu] = items ?? [];
    expect(menu.label).toBe('Simulate errors');
    const options = 'items' in menu && menu.items ? menu.items : [];
    expect(options.map(({ label }) => label)).toEqual([
      'No error',
      'No data in bucket',
      'Access denied',
      'Data source unreachable',
      'File parse error',
      'Unknown error',
    ]);
    expect(
      options.filter(({ iconType }) => iconType === 'check').map(({ label }) => label)
    ).toEqual(['Access denied']);

    options[4].run?.();
    expect(onScenarioChange).toHaveBeenCalledWith('parse_error');
  });
});
