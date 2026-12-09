/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { describeRuleEventInput, isRuleEventInput } from './risk_input_source';
import { getItems } from '../components/risk_summary_flyout/common';

describe('inputs from rule events', () => {
  it('tells a rule event from an alert by the index of its source document', () => {
    expect(isRuleEventInput({ index: '.ds-.rule-events-2026.12.04-000001' })).toBe(true);
    expect(isRuleEventInput({ index: '.alerts-security.alerts-default' })).toBe(false);
  });

  it('names a finding as a policy finding with its policy', () => {
    expect(
      describeRuleEventInput({
        description: 'Policy finding from ai-security-demo-tool-not-approved',
      })
    ).toBe('Policy finding · AI tool that is not on the approved list');
    expect(describeRuleEventInput({ description: 'Policy finding from some-other-rule' })).toBe(
      'Policy finding'
    );
  });

  it('labels the summary row for what it holds', () => {
    const risk = (inputs: Array<{ index: string }>) =>
      ({ name: 'u', risk: { category_1_score: 8.32, category_1_count: 1, inputs } }) as never;
    expect(
      getItems(risk([{ index: '.alerts-security.alerts-default' }]), false, false)[0].category
    ).toBe('Alerts');
    expect(
      getItems(risk([{ index: '.ds-.rule-events-2026.12.04-000001' }]), false, false)[0].category
    ).toBe('Alerts and policy findings');
  });
});
