/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { dataParseYamlStepDefinition } from './data_parse_yaml_step';
import type { StepHandlerContext } from '../../step_registry/types';

describe('dataParseYamlStepDefinition', () => {
  const createMockContext = (
    config: { source: unknown },
    input: Record<string, unknown> = {}
  ): StepHandlerContext<any, any> => ({
    config,
    input,
    rawInput: input as any,
    contextManager: {
      getContext: jest.fn(),
      getFakeRequest: jest.fn(),
      getScopedEsClient: jest.fn(),
      renderInputTemplate: jest.fn((val) => val),
      callKibanaApi: jest.fn(),
    },
    logger: {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    },
    abortSignal: new AbortController().signal,
    stepId: 'test-parse-yaml-step',
    stepType: 'data.parseYaml',
  });

  it('parses a YAML object', async () => {
    const context = createMockContext({ source: 'name: Alice\nage: 30\n' });
    const result = await dataParseYamlStepDefinition.handler(context);

    expect(result.output).toEqual({ name: 'Alice', age: 30 });
  });

  it('parses a YAML list and nested values', async () => {
    const context = createMockContext({
      source: 'user:\n  name: Alice\ntags:\n  - admin\n  - user\n',
    });
    const result = await dataParseYamlStepDefinition.handler(context);

    expect(result.output).toEqual({ user: { name: 'Alice' }, tags: ['admin', 'user'] });
  });

  it('returns JSON-compatible values for YAML 1.1 collection tags', async () => {
    const context = createMockContext({
      source: 'set: !!set {one: null, two: null}\nomap: !!omap [{a: 1}, {b: 2}]\n',
    });
    const result = await dataParseYamlStepDefinition.handler(context);

    expect(result.output).toEqual({
      set: { one: null, two: null },
      omap: [{ a: 1 }, { b: 2 }],
    });
  });

  it('returns non-finite numbers as strings', async () => {
    const context = createMockContext({ source: 'a: .inf\nb: -.inf\nc: .nan\nd: [1e400]\n' });
    const result = await dataParseYamlStepDefinition.handler(context);

    expect(result.output).toEqual({ a: 'Infinity', b: '-Infinity', c: 'NaN', d: ['Infinity'] });
  });

  it('returns an invalid YAML error for an alias bomb', async () => {
    const context = createMockContext({
      source:
        'a: &a [x, x, x, x, x, x, x, x, x, x]\nb: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a]\nc: [*b, *b, *b, *b, *b, *b, *b, *b, *b, *b]\n',
    });
    const result = await dataParseYamlStepDefinition.handler(context);

    expect(result.error?.message).toContain('Invalid YAML: Excessive alias count');
  });

  it('returns a non-string source as-is', async () => {
    const source = { name: 'Alice' };
    const context = createMockContext({ source });
    const result = await dataParseYamlStepDefinition.handler(context);

    expect(result.output).toEqual(source);
  });

  it('returns an error for invalid YAML', async () => {
    const context = createMockContext({ source: 'items:\n  - one\n - two\n' });
    const result = await dataParseYamlStepDefinition.handler(context);

    expect(result.error).toBeDefined();
    expect(result.error?.message).toContain('Invalid YAML');
  });

  it('returns an error when the source is missing', async () => {
    const context = createMockContext({ source: null });
    const result = await dataParseYamlStepDefinition.handler(context);

    expect(result.error?.message).toBe('Source is null or undefined');
  });

  it('returns an error when the source exceeds 1 MB', async () => {
    const context = createMockContext({ source: 'x'.repeat(1024 * 1024 + 1) });
    const result = await dataParseYamlStepDefinition.handler(context);

    expect(result.error?.message).toContain('exceeds maximum allowed size');
  });
});
