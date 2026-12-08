/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Unit } from './unit_repository';
import {
  getProcessingDiagnostics,
  getRoutingDiagnostics,
  pointsAtDestination,
  traceProcessingDiagnostics,
  traceRoutingDiagnostics,
} from './unit_diagnostics';

const fetchError = (diagnostics: object[]) =>
  Object.assign(new Error('Bad Request'), {
    name: 'HttpFetchError',
    request: {},
    body: { statusCode: 400, attributes: { data: { valid: false, diagnostics } } },
  });

describe('getProcessingDiagnostics', () => {
  const stagedUnit: Unit = {
    unit: {
      sources: [{ id: 'src', type: 'otlp', supported_telemetry: ['logs'] }],
      destinations: [{ id: 'es', type: 'elasticsearch', supported_telemetry: ['logs'] }],
      processors: [
        { id: 'add-fields-1', type: 'add_fields', supported_telemetry: ['logs'] },
        { id: 'add-fields-2', type: 'add_fields', supported_telemetry: ['logs'] },
      ],
      pipelines: [
        {
          id: 'main',
          supported_telemetry: ['logs'],
          config: [
            { name: 'sources', value: ['src'] },
            { name: 'processors', value: ['add-fields-1', 'add-fields-2'] },
            { name: 'destinations', value: ['es'] },
          ],
        },
      ],
    },
    ui_metadata: {},
  };

  it('traces diagnostics given as a list, as the review check returns them', () => {
    expect(
      traceProcessingDiagnostics(
        [
          {
            severity: 'error',
            code: 'E027',
            message: 'invalid config',
            path: '/processors/0/config/0',
          },
        ],
        stagedUnit
      )
    ).toEqual([{ code: 'E027', message: 'invalid config', processorId: 'add-fields-1' }]);
  });

  it('traces schema violations by the index in the message and compiler errors by the pointer', () => {
    expect(
      getProcessingDiagnostics(
        fetchError([
          {
            code: 'E034_SCHEMA_VIOLATION',
            message:
              'processors.1.config.0.value.0.path: String length must be greater than or equal to 1',
            severity: 'error',
          },
          { code: 'E027', message: 'invalid config', path: '/processors/0/config/0' },
        ]),
        stagedUnit
      )
    ).toEqual([
      {
        code: 'E034_SCHEMA_VIOLATION',
        message:
          'processors.1.config.0.value.0.path: String length must be greater than or equal to 1',
        processorId: 'add-fields-2',
      },
      { code: 'E027', message: 'invalid config', processorId: 'add-fields-1' },
    ]);
  });

  it('drops diagnostics it cannot trace to a processor', () => {
    expect(
      getProcessingDiagnostics(
        fetchError([
          { code: 'E017', message: 'pipeline has no way out', path: '/pipelines/0' },
          { code: 'E002', message: 'unknown processor', path: '/processors/5' },
          { code: 'E016', message: 'pipeline references processors.1 twice', path: '/pipelines/0' },
          { code: 'E099', message: 'see processors.0 for the conflicting field' },
        ]),
        stagedUnit
      )
    ).toEqual([]);
  });

  it('returns nothing for errors that are not HTTP responses', () => {
    expect(getProcessingDiagnostics(new Error('boom'), stagedUnit)).toEqual([]);
  });
});

describe('getRoutingDiagnostics', () => {
  const routedUnit: Unit = {
    unit: {
      sources: [{ id: 'src', type: 'otlp', supported_telemetry: ['logs'] }],
      destinations: [{ id: 'es', type: 'elasticsearch', supported_telemetry: ['logs'] }],
      processors: [{ id: 'tag', type: 'add_fields', supported_telemetry: ['logs'] }],
      pipelines: [
        {
          id: 'main',
          supported_telemetry: ['logs'],
          config: [
            { name: 'sources', value: ['src'] },
            { name: 'processors', value: ['tag'] },
            {
              name: 'routes',
              value: [
                // Not connected yet, so it is left out of the unit as sent.
                { when: 'body == "new"', destinations: [] },
                { when: 'body == "x"', destinations: ['es'] },
                { destinations: ['es'] },
              ],
            },
          ],
        },
      ],
    },
    ui_metadata: {},
  };

  it('traces diagnostics given as a list, as the review check returns them', () => {
    expect(
      traceRoutingDiagnostics(
        [
          {
            severity: 'error',
            code: 'E050',
            message: 'bad condition',
            path: '/pipelines/0/config/2/value/0/when',
          },
        ],
        routedUnit
      )
    ).toEqual([{ code: 'E050', message: 'bad condition', pipelineId: 'main', ruleIndex: 1 }]);
  });

  it('traces a condition error back to the staged rule, past rules left out of the save', () => {
    expect(
      getRoutingDiagnostics(
        fetchError([
          {
            severity: 'error',
            code: 'E050',
            message: 'bad condition',
            path: '/pipelines/0/config/2/value/0/when',
          },
        ]),
        routedUnit
      )
    ).toEqual([{ code: 'E050', message: 'bad condition', pipelineId: 'main', ruleIndex: 1 }]);
  });

  it('reads schema violations by the location in the message, and keeps node-level ones', () => {
    expect(
      getRoutingDiagnostics(
        fetchError([
          {
            severity: 'error',
            code: 'E034_SCHEMA_VIOLATION',
            message: 'pipelines.0.config.2.value.1.when: String must not be empty',
          },
          {
            severity: 'error',
            code: 'E017',
            message: 'pipeline has no way out',
            path: '/pipelines/0',
          },
        ]),
        routedUnit
      )
    ).toEqual([
      {
        code: 'E034_SCHEMA_VIOLATION',
        message: 'pipelines.0.config.2.value.1.when: String must not be empty',
        pipelineId: 'main',
        ruleIndex: 2,
      },
      { code: 'E017', message: 'pipeline has no way out', pipelineId: 'main' },
    ]);
  });

  it("ignores diagnostics about a pipeline's processing, other pipelines or other parts", () => {
    expect(
      getRoutingDiagnostics(
        fetchError([
          { severity: 'error', code: 'E027', message: 'bad', path: '/pipelines/0/config/1' },
          { severity: 'error', code: 'E002', message: 'bad', path: '/pipelines/4' },
          { severity: 'error', code: 'E003', message: 'bad', path: '/processors/0' },
        ]),
        routedUnit
      )
    ).toEqual([]);
    expect(getRoutingDiagnostics(new Error('offline'), routedUnit)).toEqual([]);
  });
});

describe('pointsAtDestination', () => {
  it.each([
    ['a pointer at it', { path: '/destinations/2', message: 'bad' }, true],
    ['a pointer inside it', { path: '/destinations/2/config/0/value', message: 'bad' }, true],
    ['a location prefix', { message: 'destinations.2.config.0.value: Required' }, true],
    ['a pointer at another destination', { path: '/destinations/1', message: 'bad' }, false],
    ['a longer index', { path: '/destinations/20', message: 'bad' }, false],
    ['a pointer elsewhere', { path: '/pipelines/2', message: 'destinations.2: bad' }, false],
    ['no location', { message: 'bad' }, false],
  ])('answers %s', (_, diagnostic, expected) => {
    expect(pointsAtDestination(diagnostic, 2)).toBe(expected);
  });
});
