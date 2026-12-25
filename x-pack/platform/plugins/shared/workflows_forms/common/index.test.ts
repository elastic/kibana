/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getWorkflowFormApiPath,
  getWorkflowFormApiRequest,
  parseWorkflowFormLocation,
  parseWorkflowFormPath,
  getStableWorkflowFormPath,
} from '.';

describe('parseWorkflowFormPath', () => {
  it('reads the link id', () => {
    expect(parseWorkflowFormPath('/forms/abc_-9')).toBe('abc_-9');
  });

  it('accepts a trailing slash', () => {
    expect(parseWorkflowFormPath('/forms/abc/')).toBe('abc');
  });

  it.each([
    ['another app', '/app/workflows'],
    ['a missing link id', '/forms/'],
    ['an extra segment', '/forms/abc/extra'],
    ['a character outside base64url', '/forms/a%20b'],
  ])('returns undefined for %s', (_, path) => {
    expect(parseWorkflowFormPath(path)).toBeUndefined();
  });
});

describe('getWorkflowFormApiPath', () => {
  it('puts the link id in the API path', () => {
    expect(getWorkflowFormApiPath('abc')).toBe('/internal/workflows/forms/abc');
  });
});

describe('parseWorkflowFormLocation', () => {
  it('reads a form link', () => {
    expect(parseWorkflowFormLocation('/forms/abc', '')).toEqual({
      kind: 'form',
      formLinkId: 'abc',
    });
  });

  it('reads a resume form link with its token', () => {
    expect(parseWorkflowFormLocation('/forms/resume/exec-1/step%201/', '?token=secret')).toEqual({
      kind: 'resume',
      executionId: 'exec-1',
      stepId: 'step 1',
      token: 'secret',
    });
  });

  it.each([
    ['a resume link without a token', '/forms/resume/exec-1/step-1', ''],
    ['a resume link with an empty token', '/forms/resume/exec-1/step-1', '?token='],
    ['a resume link without a step id', '/forms/resume/exec-1', '?token=secret'],
    ['a resume link with an extra segment', '/forms/resume/a/b/c', '?token=secret'],
    ['a resume link with a bad escape', '/forms/resume/%E0%A4%A/step-1', '?token=secret'],
    ['another app', '/app/workflows', '?token=secret'],
  ])('returns undefined for %s', (_, path, search) => {
    expect(parseWorkflowFormLocation(path, search)).toBeUndefined();
  });
});

describe('getWorkflowFormApiRequest', () => {
  it('uses the form API for a form', () => {
    expect(getWorkflowFormApiRequest({ kind: 'form', formLinkId: 'abc' })).toEqual({
      path: '/internal/workflows/forms/abc',
    });
  });

  it('uses the resume API with the token for a resume form', () => {
    expect(
      getWorkflowFormApiRequest({
        kind: 'resume',
        executionId: 'exec 1',
        stepId: 'step-1',
        token: 'secret',
      })
    ).toEqual({
      path: '/internal/workflows/resume/exec%201/step-1',
      query: { token: 'secret' },
    });
  });
});

describe('getStableWorkflowFormPath', () => {
  it('returns the stable path of a form, without the form link ID', () => {
    expect(getStableWorkflowFormPath('/forms/the-form-link-id')).toBe('/forms/[formLinkId]');
  });

  it('returns the stable form path for a path that the form route does not accept', () => {
    expect(getStableWorkflowFormPath('/forms/the-form-link-id/more#hash')).toBe(
      '/forms/[formLinkId]'
    );
  });

  it('returns the stable path of a resume form, without the execution ID and the step ID', () => {
    expect(getStableWorkflowFormPath('/forms/resume/exec-1/step-1')).toBe(
      '/forms/resume/[executionId]/[stepId]'
    );
  });

  it('returns undefined for a path outside the forms app', () => {
    expect(getStableWorkflowFormPath('/app/workflows')).toBeUndefined();
    expect(getStableWorkflowFormPath('/formsets/abc')).toBeUndefined();
  });
});
