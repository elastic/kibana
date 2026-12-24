/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ATTACK_DISCOVERY_CONDITIONAL_RESPONSE,
  ATTACK_DISCOVERY_DEFAULT,
  ATTACK_DISCOVERY_REFINE,
  attackDiscoveryPrompts,
  promptDictionary,
} from './attack_discovery_prompts';

const getPrompt = (promptId: string): string | undefined =>
  attackDiscoveryPrompts.find((prompt) => prompt.promptId === promptId)?.prompt.default;

describe('attack discovery prompts', () => {
  it('asks for containment advice that waits on confirming the activity is malicious', () => {
    expect(ATTACK_DISCOVERY_CONDITIONAL_RESPONSE).toMatch(/conditional on first confirming/);
    expect(ATTACK_DISCOVERY_CONDITIONAL_RESPONSE).toMatch(/never state a containment action/);
  });

  it.each([
    ['default', promptDictionary.attackDiscoveryDefault, ATTACK_DISCOVERY_DEFAULT],
    ['refine', promptDictionary.attackDiscoveryRefine, ATTACK_DISCOVERY_REFINE],
  ])('includes the conditional-response rule in the %s prompt', (_, promptId, text) => {
    expect(text).toContain(ATTACK_DISCOVERY_CONDITIONAL_RESPONSE);
    expect(getPrompt(promptId)).toContain(ATTACK_DISCOVERY_CONDITIONAL_RESPONSE);
  });
});
