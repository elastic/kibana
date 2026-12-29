/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { NewPackagePolicyInput, NewPackagePolicyInputStream } from '../../../common/types';

import { preserveInputConfig } from './preserve_input_config';

const makeStream = (
  dataset: string,
  overrides: Partial<NewPackagePolicyInputStream> = {}
): NewPackagePolicyInputStream => ({
  enabled: true,
  data_stream: { type: 'logs', dataset },
  vars: {},
  ...overrides,
});

const makeInput = (overrides: Partial<NewPackagePolicyInput> = {}): NewPackagePolicyInput => ({
  type: 'osquery',
  policy_template: 'osquery_manager',
  enabled: true,
  streams: [makeStream('osquery_manager.result')],
  ...overrides,
});

describe('preserveInputConfig', () => {
  it('preserves input-level and stream-level config on exact match', () => {
    const existingInputConfig = {
      osquery: {
        value: {
          packs: {
            'default--mypack': { queries: { q1: { query: 'select 1', interval: 60 } } },
          },
        },
      },
    };
    const existingStreamConfig = {
      processors: { value: [{ add_tags: { tags: ['out-of-band'] } }] },
    };

    const existingInputs = [
      makeInput({
        config: existingInputConfig,
        streams: [makeStream('osquery_manager.result', { config: existingStreamConfig })],
      }),
    ];
    const newInputs = [
      makeInput({
        vars: { interval: { value: '30s', type: 'text' } },
        streams: [makeStream('osquery_manager.result', { enabled: false })],
      }),
    ];

    const result = preserveInputConfig(newInputs, existingInputs);

    expect(result[0].config).toEqual(existingInputConfig);
    expect(result[0].config).not.toBe(existingInputConfig);
    expect(result[0].vars).toEqual({ interval: { value: '30s', type: 'text' } });
    expect(result[0].streams[0].enabled).toBe(false);
    expect(result[0].streams[0].config).toEqual(existingStreamConfig);
    expect(result[0].streams[0].config).not.toBe(existingStreamConfig);
  });

  it('returns the original array reference when there is no config to preserve', () => {
    const existingInputs = [makeInput()];
    const newInputs = [makeInput()];

    expect(preserveInputConfig(newInputs, existingInputs)).toBe(newInputs);
    expect(preserveInputConfig(newInputs, undefined)).toBe(newInputs);
    expect(preserveInputConfig([], existingInputs)).toEqual([]);
  });

  it('distinguishes inputs sharing the same type by policy_template and effective name', () => {
    const existingInputs = [
      makeInput({
        type: 'logfile',
        policy_template: 'template_a',
        name: 'custom_a',
        config: { a: { value: 1 } },
        streams: [makeStream('pkg.a', { config: { sa: { value: 'a' } } })],
      }),
      makeInput({
        type: 'logfile',
        policy_template: 'template_b',
        name: 'custom_b',
        config: { b: { value: 2 } },
        streams: [makeStream('pkg.b', { config: { sb: { value: 'b' } } })],
      }),
    ];
    const newInputs = [
      makeInput({
        type: 'logfile',
        policy_template: 'template_b',
        name: 'custom_b',
        streams: [makeStream('pkg.b')],
      }),
      makeInput({
        type: 'logfile',
        policy_template: 'template_a',
        name: 'custom_a',
        streams: [makeStream('pkg.a')],
      }),
    ];

    const result = preserveInputConfig(newInputs, existingInputs);

    expect(result[0].config).toEqual({ b: { value: 2 } });
    expect(result[0].streams[0].config).toEqual({ sb: { value: 'b' } });
    expect(result[1].config).toEqual({ a: { value: 1 } });
    expect(result[1].streams[0].config).toEqual({ sa: { value: 'a' } });
  });

  it('does not cross-match an unnamed input with a named input of the same type', () => {
    const existingInputs = [
      makeInput({ type: 'otelcol', name: 'otel_primary', config: { k: { value: 'primary' } } }),
    ];
    const newInputs = [makeInput({ type: 'otelcol', name: undefined })];

    const result = preserveInputConfig(newInputs, existingInputs);

    expect(result).toBe(newInputs);
    expect(result[0].config).toBeUndefined();
  });

  it('matches legacy stored inputs without policy_template when unambiguous', () => {
    const existingInputs = [
      makeInput({
        type: 'endpoint',
        policy_template: undefined,
        config: { policy: { value: { windows: {} } } },
        streams: [makeStream('endpoint.alerts', { config: { flag: { value: true } } })],
      }),
    ];
    const newInputs = [
      makeInput({
        type: 'endpoint',
        policy_template: 'endpoint',
        streams: [makeStream('endpoint.alerts')],
      }),
    ];

    const result = preserveInputConfig(newInputs, existingInputs);

    expect(result[0].config).toEqual({ policy: { value: { windows: {} } } });
    expect(result[0].streams[0].config).toEqual({ flag: { value: true } });
  });

  it('skips legacy fallback when multiple new or existing inputs share the same type and name', () => {
    const existingLegacy = [
      makeInput({
        type: 'logfile',
        policy_template: undefined,
        config: { legacy: { value: true } },
      }),
    ];
    const twoNewInputs = [
      makeInput({ type: 'logfile', policy_template: 'tpl_a' }),
      makeInput({ type: 'logfile', policy_template: 'tpl_b' }),
    ];

    expect(preserveInputConfig(twoNewInputs, existingLegacy)).toBe(twoNewInputs);

    const existingMixed = [
      makeInput({ type: 'logfile', policy_template: undefined, config: { legacy: { value: 1 } } }),
      makeInput({ type: 'logfile', policy_template: 'tpl_a', config: { tplA: { value: 2 } } }),
    ];
    const oneNewInput = [makeInput({ type: 'logfile', policy_template: 'tpl_b' })];

    expect(preserveInputConfig(oneNewInput, existingMixed)).toBe(oneNewInput);
  });

  it('skips ambiguous duplicate input keys and duplicate stream datasets', () => {
    const duplicateExistingInputs = [
      makeInput({ config: { first: { value: 1 } } }),
      makeInput({ config: { second: { value: 2 } } }),
    ];
    const newSingleInput = [makeInput()];

    expect(preserveInputConfig(newSingleInput, duplicateExistingInputs)).toBe(newSingleInput);

    const existingDuplicateStreams = [
      makeInput({
        config: { keep: { value: true } },
        streams: [
          makeStream('pkg.dup', { config: { a: { value: 1 } } }),
          makeStream('pkg.dup', { config: { b: { value: 2 } } }),
          makeStream('pkg.unique', { config: { u: { value: 3 } } }),
        ],
      }),
    ];
    const newWithUniqueAndDup = [
      makeInput({
        streams: [makeStream('pkg.dup'), makeStream('pkg.unique')],
      }),
    ];

    const result = preserveInputConfig(newWithUniqueAndDup, existingDuplicateStreams);

    expect(result[0].config).toEqual({ keep: { value: true } });
    expect(result[0].streams[0].config).toBeUndefined();
    expect(result[0].streams[1].config).toEqual({ u: { value: 3 } });
  });

  it('distinguishes streams sharing the same dataset by data_stream.type', () => {
    const existingInputs = [
      makeInput({
        streams: [
          makeStream('pkg.shared', {
            data_stream: { type: 'logs', dataset: 'pkg.shared' },
            config: { logCfg: { value: 'logs' } },
          }),
          makeStream('pkg.shared', {
            data_stream: { type: 'metrics', dataset: 'pkg.shared' },
            config: { metricCfg: { value: 'metrics' } },
          }),
        ],
      }),
    ];
    const newInputs = [
      makeInput({
        streams: [
          makeStream('pkg.shared', {
            data_stream: { type: 'metrics', dataset: 'pkg.shared' },
          }),
          makeStream('pkg.shared', {
            data_stream: { type: 'logs', dataset: 'pkg.shared' },
          }),
        ],
      }),
    ];

    const result = preserveInputConfig(newInputs, existingInputs);

    expect(result[0].streams[0].config).toEqual({ metricCfg: { value: 'metrics' } });
    expect(result[0].streams[1].config).toEqual({ logCfg: { value: 'logs' } });
  });

  it('does not overwrite config already present on new inputs or streams', () => {
    const existingInputs = [
      makeInput({
        config: { old: { value: 1 } },
        streams: [makeStream('osquery_manager.result', { config: { oldStream: { value: 1 } } })],
      }),
    ];
    const newInputs = [
      makeInput({
        config: { fresh: { value: 2 } },
        streams: [makeStream('osquery_manager.result', { config: { freshStream: { value: 2 } } })],
      }),
    ];

    const result = preserveInputConfig(newInputs, existingInputs);

    expect(result).toBe(newInputs);
    expect(result[0].config).toEqual({ fresh: { value: 2 } });
    expect(result[0].streams[0].config).toEqual({ freshStream: { value: 2 } });
  });

  it('preserves config on disabled inputs and drops config for removed inputs and streams', () => {
    const existingInputs = [
      makeInput({
        enabled: false,
        config: { kept: { value: true } },
        streams: [
          makeStream('osquery_manager.result', { config: { keptStream: { value: 1 } } }),
          makeStream('osquery_manager.removed', { config: { droppedStream: { value: 2 } } }),
        ],
      }),
      makeInput({
        type: 'removed_input',
        policy_template: 'removed_tpl',
        config: { droppedInput: { value: 3 } },
      }),
    ];
    const newInputs = [
      makeInput({
        enabled: false,
        streams: [makeStream('osquery_manager.result')],
      }),
    ];

    const result = preserveInputConfig(newInputs, existingInputs);

    expect(result).toHaveLength(1);
    expect(result[0].enabled).toBe(false);
    expect(result[0].config).toEqual({ kept: { value: true } });
    expect(result[0].streams).toHaveLength(1);
    expect(result[0].streams[0].config).toEqual({ keptStream: { value: 1 } });
  });
});
