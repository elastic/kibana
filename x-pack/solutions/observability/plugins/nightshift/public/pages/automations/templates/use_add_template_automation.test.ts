/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { canSaveAutomation } from '../flyouts/form/validation';
import { AUTOMATION_TEMPLATES } from './automation_templates';
import { toUniqueName, withDefaultChannel } from './use_add_template_automation';

describe('withDefaultChannel', () => {
  it.each(AUTOMATION_TEMPLATES.map((template) => [template.id, template] as const))(
    'makes %s savable once a channel is connected',
    (_id, template) => {
      expect(canSaveAutomation(withDefaultChannel(template.toFormValues(), 'C123'))).toBe(true);
    }
  );

  it('keeps a channel the user already picked', () => {
    const [template] = AUTOMATION_TEMPLATES;
    const values = template.toFormValues();
    const picked = { ...values, slackAction: { target: 'channel' as const, destination: 'C999' } };
    expect(withDefaultChannel(picked, 'C123').slackAction?.destination).toBe('C999');
  });
});

describe('toUniqueName', () => {
  it.each([
    [[], 'Triage'],
    [['Triage'], 'Triage (2)'],
    [['Triage', 'Triage (2)'], 'Triage (3)'],
  ])('with existing %j returns %s', (existing, expected) => {
    expect(toUniqueName('Triage', new Set(existing))).toBe(expected);
  });
});
