/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { cloneDeep } from 'lodash';
import { comparePolicies } from './test_policy';
import {
  getTestProjectSyntheticsPolicy,
  getTestProjectSyntheticsPolicyLightweight,
} from './test_project_monitor_policy';

const baseBrowserArgs = {
  inputs: {},
  name: 'check if title is present-loc',
  id: 'monitor-1',
  configId: 'cfg-1',
  projectId: 'proj-1',
  locationId: 'loc-1',
  locationName: 'Test private location',
  kibanaUrl: 'http://localhost:5601',
};

const baseHttpArgs = {
  inputs: {},
  name: 'My Monitor 3',
  id: 'monitor-2',
  configId: 'cfg-2',
  projectId: 'proj-1',
  locationId: 'loc-1',
  locationName: 'Test private location',
  kibanaUrl: 'http://localhost:5601',
};

const getFirstStream = (policy: ReturnType<typeof getTestProjectSyntheticsPolicy>) => {
  const stream = policy.inputs[0]?.streams?.[0];
  if (!stream?.vars) {
    throw new Error('Expected first input stream with vars');
  }
  return {
    vars: stream.vars as Record<string, { type: string; value: unknown }>,
    compiledStream: stream.compiled_stream as Record<string, unknown>,
  };
};

describe('comparePolicies', () => {
  test('passes for 1.13.0 plaintext browser and http project policies', () => {
    const browserExpected = getTestProjectSyntheticsPolicy(baseBrowserArgs);
    const browserActual = cloneDeep(browserExpected);
    browserActual.inputs = browserActual.inputs.filter((input) => input.enabled);
    comparePolicies(browserActual, browserExpected);

    const httpExpected = getTestProjectSyntheticsPolicyLightweight(baseHttpArgs);
    const httpActual = cloneDeep(httpExpected);
    httpActual.inputs = httpActual.inputs.filter((input) => input.enabled);
    comparePolicies(httpActual, httpExpected);
  });

  test('passes for 1.14.0 browser project policy with scalar secret reference', () => {
    const expected = getTestProjectSyntheticsPolicy(baseBrowserArgs);
    const actual = cloneDeep(expected);
    actual.inputs = actual.inputs.filter((input) => input.enabled);

    const { vars, compiledStream } = getFirstStream(actual);
    vars['source.project.content'] = {
      type: 'text',
      value: { id: 'sec-proj-1', isSecretRef: true },
    };
    compiledStream['source.project.content'] = '$co.elastic.secret{sec-proj-1}';
    actual.secret_references = [{ id: 'sec-proj-1' }];

    comparePolicies(actual, expected);
  });

  test('passes for 1.14.0 http policy with yaml var type upgrades, scalar secret, and structured yaml secret', () => {
    const expected = getTestProjectSyntheticsPolicyLightweight(baseHttpArgs);
    const actual = cloneDeep(expected);
    actual.inputs = actual.inputs.filter((input) => input.enabled);

    const { vars, compiledStream } = getFirstStream(actual);
    vars.username.type = 'yaml';
    vars.password.type = 'yaml';
    vars['check.request.body'] = {
      type: 'yaml',
      value: { id: 'sec-body-1', isSecretRef: true },
    };
    vars['check.response.json'] = {
      type: 'yaml',
      value: {
        ids: ['sec-json-1', 'sec-json-2'],
        yaml: '[{"description":"$co.elastic.secret{sec-json-1}","expression":"$co.elastic.secret{sec-json-2}"}]',
        isSecretRef: true,
      },
    };
    compiledStream['check.request.body'] = '$co.elastic.secret{sec-body-1}';
    compiledStream['check.response.json'] = [
      {
        description: '$co.elastic.secret{sec-json-1}',
        expression: '$co.elastic.secret{sec-json-2}',
      },
    ];
    actual.secret_references = [{ id: 'sec-body-1' }, { id: 'sec-json-1' }, { id: 'sec-json-2' }];

    comparePolicies(actual, expected);
  });

  test('fails when compiled_stream secret placeholder does not match var secret id', () => {
    const expected = getTestProjectSyntheticsPolicy(baseBrowserArgs);
    const actual = cloneDeep(expected);
    actual.inputs = actual.inputs.filter((input) => input.enabled);

    const { vars, compiledStream } = getFirstStream(actual);
    vars['source.project.content'] = {
      type: 'text',
      value: { id: 'sec-proj-1', isSecretRef: true },
    };
    compiledStream['source.project.content'] = '$co.elastic.secret{wrong-id}';
    actual.secret_references = [{ id: 'sec-proj-1' }];

    expect(() => comparePolicies(actual, expected)).toThrow(/sec-proj-1/);
  });

  test('fails when top-level secret_references does not match extracted secret ids', () => {
    const expected = getTestProjectSyntheticsPolicy(baseBrowserArgs);
    const actual = cloneDeep(expected);
    actual.inputs = actual.inputs.filter((input) => input.enabled);

    const { vars, compiledStream } = getFirstStream(actual);
    vars['source.project.content'] = {
      type: 'text',
      value: { id: 'sec-proj-1', isSecretRef: true },
    };
    compiledStream['source.project.content'] = '$co.elastic.secret{sec-proj-1}';
    actual.secret_references = [];

    expect(() => comparePolicies(actual, expected)).toThrow(/sec-proj-1/);
  });

  test('fails when a secret ref is present for a var expected to be empty', () => {
    const expected = getTestProjectSyntheticsPolicyLightweight(baseHttpArgs);
    const actual = cloneDeep(expected);
    actual.inputs = actual.inputs.filter((input) => input.enabled);

    const { vars } = getFirstStream(actual);
    vars.password = {
      type: 'yaml',
      value: { id: 'sec-unexpected', isSecretRef: true },
    };
    actual.secret_references = [{ id: 'sec-unexpected' }];

    expect(() => comparePolicies(actual, expected)).toThrow(/false/);
  });
});
