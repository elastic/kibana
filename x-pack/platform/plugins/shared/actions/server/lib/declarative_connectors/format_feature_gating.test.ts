/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loadFixture } from './__fixtures__/load_fixture';
import { parseDeclarativeConnectorSpec } from './parse_declarative_connector_spec';
import { DeclarativeConnectorSpecError } from './types';

const FIXTURES = [
  ['conditional_values', 'conditional-values-1.0.yaml'],
  ['request_variants', 'request-variants-1.0.yaml'],
  ['template_filters', 'template_filters-1.0.yaml'],
] as const;

describe('format feature gating', () => {
  it.each(FIXTURES)('accepts a spec using %s at schemaVersion 2', (_feature, fixture) => {
    expect(() => parseDeclarativeConnectorSpec(loadFixture(fixture))).not.toThrow();
  });

  it.each(FIXTURES)('refuses a spec using %s that declares schemaVersion 1', (feature, fixture) => {
    const raw = loadFixture(fixture).replace('schemaVersion: 2', 'schemaVersion: 1');

    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(DeclarativeConnectorSpecError);
    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(
      `declares schemaVersion 1 but uses "${feature}" (needs schemaVersion 2)`
    );
  });

  it('still accepts a plain spec at schemaVersion 1', () => {
    const raw = loadFixture('abuseipdb-1.1.yaml');

    expect(raw).toContain('schemaVersion: 1');
    expect(() => parseDeclarativeConnectorSpec(raw)).not.toThrow();
  });
});
