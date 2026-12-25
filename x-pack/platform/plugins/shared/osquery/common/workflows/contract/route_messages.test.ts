/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { agentsNotEligibleMessage, MAX_NAMED_INELIGIBLE_AGENTS } from './route_messages';

describe('agentsNotEligibleMessage', () => {
  it('should name every agent when there are few', () => {
    expect(agentsNotEligibleMessage(['a', 'b'])).toContain('a, b.');
  });

  it('should cap the named agents and add a count', () => {
    const ids = Array.from({ length: MAX_NAMED_INELIGIBLE_AGENTS + 3 }, (_, i) => `agent-${i}`);
    const message = agentsNotEligibleMessage(ids);

    expect(message).toContain('agent-9');
    expect(message).not.toContain('agent-10');
    expect(message).toContain('and 3 more');
  });
});
