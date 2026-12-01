/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AIConnector } from '@kbn/elastic-assistant/impl/connectorland/connector_selector';
import { getOnboardingDefaultConnector } from './get_onboarding_default_connector';

const connector = (id: string, overrides: Partial<AIConnector> = {}): AIConnector =>
  ({ id, name: id, actionTypeId: '.gen-ai', ...overrides }) as AIConnector;

describe('getOnboardingDefaultConnector', () => {
  const first = connector('first');
  const second = connector('second');

  it('returns the connector the default setting points at, even when it is not first', () => {
    expect(getOnboardingDefaultConnector([first, second], 'second')).toBe(second);
  });

  it('falls back to the first usable connector when no default is set', () => {
    expect(getOnboardingDefaultConnector([first, second], undefined)).toBe(first);
  });

  it('falls back to the first usable connector when the default does not exist', () => {
    expect(getOnboardingDefaultConnector([first, second], 'gone')).toBe(first);
  });

  it('skips a default that is missing secrets', () => {
    const missing = connector('second', { isMissingSecrets: true });

    expect(getOnboardingDefaultConnector([first, missing], 'second')).toBe(first);
  });

  it('returns undefined when there are no connectors', () => {
    expect(getOnboardingDefaultConnector(undefined, 'second')).toBeUndefined();
    expect(getOnboardingDefaultConnector([], 'second')).toBeUndefined();
  });
});
