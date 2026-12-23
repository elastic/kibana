/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getInvestigationDisplayTitle } from './investigation_fields';

const subject = (summary?: string, ruleName?: string) =>
  [{ type: 'alert', id: 'a', summary, snapshot: { rule_name: ruleName } }] as never;

describe('getInvestigationDisplayTitle', () => {
  it('uses the generated title', () => {
    expect(
      getInvestigationDisplayTitle({ title: 'Checkout', title_pending: false, subjects: [] })
    ).toBe('Checkout');
  });

  it('falls back to the first subject while the title is pending', () => {
    expect(
      getInvestigationDisplayTitle({
        title: 'New conversation',
        title_pending: true,
        subjects: subject('Subject summary', 'Rule'),
      })
    ).toBe('Subject summary');
    expect(
      getInvestigationDisplayTitle({
        title: '',
        title_pending: true,
        subjects: subject(undefined, 'Rule'),
      })
    ).toBe('Rule');
  });

  it('is undefined when nothing names it', () => {
    expect(
      getInvestigationDisplayTitle({ title: '', title_pending: true, subjects: [] })
    ).toBeUndefined();
  });
});
