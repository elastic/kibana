/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LineCounter, parseDocument } from 'yaml';
import type { ServiceAccountLookup } from './validate_service_account_reference';
import { validateServiceAccountReference } from './validate_service_account_reference';

const validate = (yaml: string, lookup: ServiceAccountLookup) => {
  const lineCounter = new LineCounter();
  const document = parseDocument(yaml, { lineCounter });
  return validateServiceAccountReference(document, lineCounter, lookup);
};

const workflowYaml = (runAs: string) =>
  ['name: test', 'settings:', `  run_as: ${runAs}`, 'steps: []'].join('\n');

const account = { id: 'runner-id', name: 'Workflow runner', enabled: true, assumable: true };

describe('validateServiceAccountReference', () => {
  it.each([
    ['owner', 'owner'],
    ['Initiator', 'initiator'],
  ])(
    'reports run_as: %s as an unavailable Run as mode without looking it up',
    async (runAs, mode) => {
      const lookup = jest.fn<ReturnType<ServiceAccountLookup>, [string]>(async () => ({
        status: 'unknown',
      }));

      const results = await validate(workflowYaml(runAs), lookup);

      expect(lookup).not.toHaveBeenCalled();
      expect(results).toEqual([
        expect.objectContaining({
          owner: 'service-account-validation',
          ruleId: 'runAsModeUnavailable',
          severity: 'error',
          message: `Run as ${mode} isn't available yet. Set settings.run_as to a service account id, or remove it.`,
          startLineNumber: 3,
          startColumn: 11,
        }),
      ]);
    }
  );

  it('reports an error when the service account does not exist', async () => {
    const lookup = jest.fn<ReturnType<ServiceAccountLookup>, [string]>(async () => ({
      status: 'not_found',
    }));

    const results = await validate(workflowYaml('missing-sa'), lookup);

    expect(lookup).toHaveBeenCalledWith('missing-sa');
    expect(results).toEqual([
      expect.objectContaining({
        owner: 'service-account-validation',
        ruleId: 'serviceAccountNotFound',
        severity: 'error',
        message: 'Service account "missing-sa" not found. Choose an existing service account.',
        startLineNumber: 3,
        startColumn: 11,
        endLineNumber: 3,
        endColumn: 21,
      }),
    ]);
  });

  it('looks up the raw ID that runtime uses, without trimming', async () => {
    const lookup = jest.fn<ReturnType<ServiceAccountLookup>, [string]>(async () => ({
      status: 'unknown',
    }));

    await validate(workflowYaml('"runner "'), lookup);

    expect(lookup).toHaveBeenCalledWith('runner ');
  });

  it.each([
    ['a stripped literal block', '|-\n    missing-sa', 'missing-sa'],
    ['a literal block, keeping its trailing newline', '|\n    missing-sa', 'missing-sa\n'],
    ['a quoted value that spans lines', '"missing\n    -sa"', 'missing -sa'],
  ])('looks up the parsed ID of %s, as runtime does', async (_, runAs, expectedId) => {
    const lookup = jest.fn<ReturnType<ServiceAccountLookup>, [string]>(async () => ({
      status: 'not_found',
    }));

    const results = await validate(workflowYaml(runAs), lookup);

    expect(lookup).toHaveBeenCalledWith(expectedId);
    expect(results).toEqual([expect.objectContaining({ ruleId: 'serviceAccountNotFound' })]);
  });

  it('reports nothing for an existing, usable service account', async () => {
    const results = await validate(workflowYaml('runner'), async () => ({
      status: 'found',
      account,
    }));

    expect(results).toEqual([]);
  });

  it.each([
    ['disabled', { ...account, enabled: false }],
    ['not assumable', { ...account, assumable: false }],
  ])('reports a warning when the service account is %s', async (_, unusable) => {
    const results = await validate(workflowYaml('runner'), async () => ({
      status: 'found',
      account: unusable,
    }));

    expect(results).toEqual([
      expect.objectContaining({
        ruleId: 'serviceAccountUnavailable',
        severity: 'warning',
      }),
    ]);
  });

  it.each([
    ['its full name when it has one', { ...account, fullName: 'Night Runner' }, 'Night Runner'],
    ['its name when it has no full name', account, 'Workflow runner'],
    [
      'its full name when it has no name',
      { id: 'runner-id', fullName: 'Night Runner', enabled: true, assumable: true },
      'Night Runner',
    ],
    [
      'its ID when it has neither',
      { id: 'runner-id', enabled: true, assumable: true },
      'runner-id',
    ],
  ])('names the account by %s in the warning', async (_, named, expectedName) => {
    const results = await validate(workflowYaml('runner'), async () => ({
      status: 'found',
      account: { ...named, enabled: false, assumable: true },
    }));

    expect(results).toEqual([
      expect.objectContaining({
        ruleId: 'serviceAccountUnavailable',
        message: `Service account "${expectedName}" is disabled or cannot be assumed. The workflow cannot run as this account.`,
      }),
    ]);
  });

  it('reports nothing when the lookup cannot tell', async () => {
    const results = await validate(workflowYaml('runner'), async () => ({ status: 'unknown' }));

    expect(results).toEqual([]);
  });

  it('reports a warning when the lookup fails unexpectedly', async () => {
    const results = await validate(workflowYaml('kibana/nonexistent'), async () => ({
      status: 'error',
    }));

    expect(results).toEqual([
      expect.objectContaining({
        owner: 'service-account-validation',
        ruleId: 'serviceAccountLookupFailed',
        severity: 'warning',
        message:
          'Could not verify service account "kibana/nonexistent". Check that the ID is valid or try again later.',
        startLineNumber: 3,
        startColumn: 11,
      }),
    ]);
  });

  it('reports a warning when the lookup callback throws', async () => {
    const results = await validate(workflowYaml('kibana/nonexistent'), async () => {
      throw new Error('upstream 500');
    });

    expect(results).toEqual([
      expect.objectContaining({
        ruleId: 'serviceAccountLookupFailed',
        severity: 'warning',
      }),
    ]);
  });

  it.each([
    ['no settings', ['name: test', 'steps: []'].join('\n')],
    ['an empty run_as', workflowYaml('""')],
    ['a null run_as', workflowYaml('')],
    ['a non-string run_as', workflowYaml('42')],
    ['an over-length run_as', workflowYaml('a'.repeat(1025))],
  ])('skips the lookup for %s', async (_, yaml) => {
    const lookup = jest.fn<ReturnType<ServiceAccountLookup>, [string]>();

    expect(await validate(yaml, lookup)).toEqual([]);
    expect(lookup).not.toHaveBeenCalled();
  });
});
