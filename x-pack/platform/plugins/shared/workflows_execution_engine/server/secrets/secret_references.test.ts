/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowYaml } from '@kbn/workflows';
import { canStepUseSecrets, findSecretReferences } from './secret_references';
import { WorkflowTemplatingEngine } from '../templating_engine';

const find = (steps: WorkflowYaml['steps'], sections: Record<string, unknown> = {}) =>
  findSecretReferences({
    definition: {
      version: '1',
      name: 'Test',
      enabled: true,
      triggers: [{ type: 'manual' }],
      steps,
      ...sections,
    },
    templatingEngine: new WorkflowTemplatingEngine(),
  });

const http = (withInputs: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  name: 'call',
  type: 'http',
  with: withInputs,
  ...extra,
});

describe('canStepUseSecrets', () => {
  it('allows http steps only', () => {
    expect(canStepUseSecrets('http')).toBe(true);
    [
      'console',
      'slack',
      'elasticsearch.search',
      'kibana.request',
      'data.set',
      'http.request',
    ].forEach((type) => expect(canStepUseSecrets(type)).toBe(false));
  });
});

describe('findSecretReferences', () => {
  it('returns the names used in the inputs of an http step', () => {
    expect(
      find([
        http({ url: 'https://x', headers: { a: '{{ secrets.one }}', b: '{{ secrets.two }}' } }),
      ])
    ).toEqual({ names: ['one', 'two'], misplaced: [], transformed: [] });
  });

  it('returns nothing for a workflow without secrets', () => {
    expect(find([http({ url: 'https://x' })])).toEqual({
      names: [],
      misplaced: [],
      transformed: [],
    });
  });

  it('finds an http step inside another step', () => {
    const inner = http({ url: '{{ secrets.token }}' });
    const outer = { name: 'outer', type: 'if', condition: 'consts.go : true', steps: [inner] };

    expect(find([outer]).names).toEqual(['token']);
  });

  it('refuses a step that is not allowed', () => {
    const step = { name: 'log', type: 'console', with: { message: '{{ secrets.token }}' } };

    expect(find([step])).toEqual({
      names: [],
      misplaced: ['step "log" (console)'],
      transformed: [],
    });
  });

  it('does not refuse a step that only mentions secrets next to a template it cannot analyze', () => {
    const step = {
      name: 'log',
      type: 'console',
      with: {
        message: '{{ steps[inputs.which].output }}',
        note: '{{ inputs.secrets.token }} see secrets.yaml',
      },
    };

    expect(find([step])).toEqual({ names: [], misplaced: [], transformed: [] });
  });

  it('refuses a field of an allowed step other than its inputs', () => {
    expect(
      find([http({ url: 'https://x' }, { if: '${{ secrets.token == "a" }}' })]).misplaced
    ).toEqual(['step "call", outside its inputs']);
    expect(find([http({ url: 'https://x' }, { name: '{{ secrets.token }}' })]).misplaced).toEqual([
      'step "{{ secrets.token }}", outside its inputs',
    ]);
  });

  it('checks the fallback steps of the workflow as steps, and the rest of its settings as a section', () => {
    const settings = (fallback: unknown[], retry?: unknown) => ({
      settings: { 'on-failure': { fallback, ...(retry ? { retry } : {}) } },
    });
    const log = { name: 'log', type: 'console', with: { message: '{{ secrets.token }}' } };

    expect(
      find([http({ url: 'https://x' })], settings([http({ url: '{{ secrets.token }}' })]))
    ).toEqual({ names: ['token'], misplaced: [], transformed: [] });
    expect(find([http({ url: 'https://x' })], settings([log])).misplaced).toEqual([
      'step "log" (console)',
    ]);
    expect(
      find([http({ url: 'https://x' })], settings([], { delay: '{{ secrets.token }}' })).misplaced
    ).toEqual(['"settings"']);
  });

  it('refuses a section of the workflow', () => {
    expect(
      find([http({ url: 'https://x' })], { consts: { token: '{{ secrets.token }}' } }).misplaced
    ).toEqual(['"consts"']);
    expect(
      find([http({ url: 'https://x' })], { consts: { all: '{{ secrets }}' } }).misplaced
    ).toEqual(['"consts"']);
  });

  it('reports a step that transforms a secret, and does not name it', () => {
    expect(find([http({ url: '{{ secrets.token | upcase }}' })])).toEqual({
      names: [],
      misplaced: [],
      transformed: ['step "call"'],
    });
    expect(find([http({ url: '{{ secrets }}' })])).toEqual({
      names: [],
      misplaced: [],
      transformed: ['step "call"'],
    });
    expect(find([http({ url: '{{ secrets[consts.name] }}' })])).toEqual({
      names: [],
      misplaced: [],
      transformed: ['step "call"'],
    });
  });

  it('refuses a range that reads a secret', () => {
    const range = '{{ (0..secrets.token) | size }}';
    const log = { name: 'log', type: 'console', with: { message: range } };

    expect(find([http({ url: 'https://x/{{ secrets.token }}', body: range })])).toEqual({
      names: [],
      misplaced: [],
      transformed: ['step "call"'],
    });
    expect(find([log])).toEqual({
      names: [],
      misplaced: ['step "log" (console)'],
      transformed: [],
    });
  });

  it('does not look inside the steps of a container as part of the container', () => {
    const inner = http({ url: '{{ secrets.token }}' });
    const outer = { name: 'outer', type: 'foreach', foreach: '["a"]', steps: [inner] };

    expect(find([outer])).toEqual({ names: ['token'], misplaced: [], transformed: [] });
  });
});
