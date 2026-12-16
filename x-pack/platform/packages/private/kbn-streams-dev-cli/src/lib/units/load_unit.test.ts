/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseUnit, substituteEnv } from './load_unit';
import { UNIT_TEMPLATES, getUnitTemplatePath } from './unit_templates';
import { loadUnitFile } from './load_unit';

const UNIT_YAML = `
sources:
  - id: in
    type: otlp
    supported_telemetry: [logs]
destinations:
  - id: out
    type: elasticsearch
    supported_telemetry: [logs]
    config:
      - name: index
        value: logs-\${env:DATASET}.otel-default
pipelines:
  - id: main
    supported_telemetry: [logs]
    config:
      - name: sources
        value: [in]
      - name: destinations
        value: [out]
`;

describe('substituteEnv', () => {
  it('replaces placeholders inside strings at any depth', () => {
    expect(
      substituteEnv({ a: ['x-${env:ONE}', { b: '${env:TWO}' }], c: 3 }, { ONE: '1', TWO: '2' })
    ).toEqual({ a: ['x-1', { b: '2' }], c: 3 });
  });

  it('collects the names of unset and empty variables', () => {
    const missing = new Set<string>();

    substituteEnv(['${env:UNSET}', '${env:EMPTY}'], { EMPTY: '' }, missing);

    expect([...missing]).toEqual(['UNSET', 'EMPTY']);
  });

  it('cannot change the structure of the document', () => {
    expect(substituteEnv({ value: '${env:INJECT}' }, { INJECT: '{ credential: stolen }' })).toEqual(
      {
        value: '{ credential: stolen }',
      }
    );
  });
});

describe('parseUnit', () => {
  it('reads a bare unit in YAML', () => {
    const unit = parseUnit(UNIT_YAML, 'unit.yaml', { DATASET: 'shop' });

    expect(unit.sources.map(({ id }) => id)).toEqual(['in']);
    expect(unit.destinations[0].config).toEqual([
      { name: 'index', value: 'logs-shop.otel-default' },
    ]);
  });

  it('reads the JSON envelope the Kibana API uses', () => {
    const bare = parseUnit(UNIT_YAML, 'unit.yaml', { DATASET: 'shop' });

    const unit = parseUnit(JSON.stringify({ unit: bare, ui_metadata: {} }), 'unit.json', {});

    expect(unit).toEqual(bare);
  });

  it('names the environment variables a unit needs', () => {
    expect(() => parseUnit(UNIT_YAML, 'unit.yaml', {})).toThrow(
      'unit.yaml needs these environment variables: DATASET'
    );
  });

  it('explains what is wrong with a document that is not a unit', () => {
    expect(() => parseUnit('sources: nope', 'unit.yaml', {})).toThrow(
      /unit\.yaml is not a Streams unit:\n\s+sources/
    );
  });
});

describe('unit templates', () => {
  const env = Object.fromEntries(
    UNIT_TEMPLATES.flatMap(({ requiredEnv = [] }) => requiredEnv).map((name) => [name, 'value'])
  );

  it.each(UNIT_TEMPLATES.map(({ id }) => id))('%s is a valid unit', (id) => {
    const unit = loadUnitFile(getUnitTemplatePath(id), env);

    expect(unit.sources.length).toBeGreaterThan(0);
    expect(unit.destinations.length).toBeGreaterThan(0);
  });

  it.each(UNIT_TEMPLATES.filter(({ requiredEnv }) => requiredEnv).map(({ id }) => id))(
    '%s declares the environment variables it reads',
    (id) => {
      expect(() => loadUnitFile(getUnitTemplatePath(id), {})).toThrow(
        'needs these environment variables'
      );
    }
  );
});
