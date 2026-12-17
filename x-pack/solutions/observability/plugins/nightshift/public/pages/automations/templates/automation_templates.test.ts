/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AUTOMATION_TEMPLATES, getAutomationTemplate } from './automation_templates';
import {
  getInstructionsError,
  getSaveBlocker,
  isTriggerValid,
  validationLabels,
} from '../flyouts/form/validation';

const USER_CHOICE_BLOCKERS = [
  validationLabels.channelRequired,
  validationLabels.personRequired,
  validationLabels.slackChannelsRequired,
];

describe('AUTOMATION_TEMPLATES', () => {
  it('has unique ids', () => {
    const ids = AUTOMATION_TEMPLATES.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(AUTOMATION_TEMPLATES.map((template) => [template.id, template] as const))(
    '%s only lacks choices the user has to make',
    (_id, template) => {
      const values = template.toFormValues();
      expect(isTriggerValid(values.trigger)).toBe(true);
      if (!values.trigger) return;
      expect(values.instructions.trim()).not.toBe('');
      expect(getInstructionsError(values.instructions, values.trigger)).toBeUndefined();
      const blocker = getSaveBlocker(values);
      expect(blocker === undefined || USER_CHOICE_BLOCKERS.includes(blocker)).toBe(true);
    }
  );

  it.each(AUTOMATION_TEMPLATES.map((template) => [template.id, template] as const))(
    '%s requires slack when it uses slack',
    (_id, template) => {
      const { slackAction, trigger } = template.toFormValues();
      if (slackAction || trigger?.kind === 'slack_message') {
        expect(template.requirements).toContain('slack');
      }
    }
  );

  it('returns fresh values on every call', () => {
    const [template] = AUTOMATION_TEMPLATES;
    expect(template.toFormValues()).not.toBe(template.toFormValues());
  });

  it('finds templates by id', () => {
    expect(getAutomationTemplate('morning-briefing')?.id).toBe('morning-briefing');
    expect(getAutomationTemplate('missing')).toBeUndefined();
  });
});
