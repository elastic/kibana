/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SlackChannelBinding } from '@kbn/elastic-apps-common';
import { canSaveAutomation } from '../flyouts/form/validation';
import { AUTOMATION_TEMPLATES } from './automation_templates';
import {
  getDefaultChannels,
  toUniqueName,
  withDefaultChannels,
} from './use_add_template_automation';

const binding = (
  channel: string,
  visibility: SlackChannelBinding['visibility'] = 'public'
): SlackChannelBinding => ({ channel, visibility, status: 'bound_to_self' });

describe('withDefaultChannels', () => {
  it.each(AUTOMATION_TEMPLATES.map((template) => [template.id, template] as const))(
    'makes %s savable when one public channel is connected',
    (_id, template) => {
      const defaults = getDefaultChannels([binding('C123')]);
      expect(canSaveAutomation(withDefaultChannels(template.toFormValues(), defaults))).toBe(true);
    }
  );

  it('never picks a channel to listen to among several, or a private one', () => {
    expect(getDefaultChannels([binding('C1'), binding('C2')])).toEqual({
      listen: undefined,
      post: 'C1',
    });
    expect(getDefaultChannels([binding('P1', 'private')])).toEqual({
      listen: undefined,
      post: undefined,
    });
  });

  it('keeps a channel the user already picked', () => {
    const [template] = AUTOMATION_TEMPLATES;
    const values = template.toFormValues();
    const picked = { ...values, slackAction: { target: 'channel' as const, destination: 'C999' } };
    expect(
      withDefaultChannels(picked, getDefaultChannels([binding('C123')])).slackAction?.destination
    ).toBe('C999');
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
