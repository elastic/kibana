/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { significantEventsAgentPrompt } from './prompt';

describe('significant events system prompt', () => {
  it('renders all placeholders', () => {
    expect(significantEventsAgentPrompt).not.toContain('{{{');
    expect(significantEventsAgentPrompt).not.toContain('}}}');
  });
});
