/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RuleReason } from '../types';
import { formReasonToApiReason } from './reason_mappers';

describe('formReasonToApiReason', () => {
  it('sends the template of an alert rule', () => {
    expect(formReasonToApiReason({ kind: 'alert', reason: { template: 'CPU high' } })).toEqual({
      template: 'CPU high',
    });
  });

  it('sends nothing when the reason was never set', () => {
    expect(formReasonToApiReason({ kind: 'alert', reason: undefined })).toBeUndefined();
  });

  it('sends nothing when the field was registered but has no template', () => {
    // An untouched form holds `{ template: undefined }` because the field is `reason.template`.
    const reason = { template: undefined } as unknown as RuleReason;

    expect(formReasonToApiReason({ kind: 'alert', reason })).toBeUndefined();
  });

  it('sends nothing for a blank template', () => {
    expect(formReasonToApiReason({ kind: 'alert', reason: { template: '   ' } })).toBeUndefined();
  });

  it('sends nothing for a signal rule', () => {
    expect(
      formReasonToApiReason({ kind: 'signal', reason: { template: 'CPU high' } })
    ).toBeUndefined();
  });
});
