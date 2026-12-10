/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildLocalHarnessInstructions } from './local_harness_instructions';

describe('buildLocalHarnessInstructions', () => {
  const text = buildLocalHarnessInstructions({
    task: 'Onboard the team "Payments"',
    kibanaUrl: 'https://kb.example.com/s/ops',
    topic: 'owners',
  });

  it('has the install, the task and the CLI steps, pointed at this Kibana', () => {
    expect(text).toContain('npm install -g @elastic/cli');
    expect(text).toContain('elastic login --url https://kb.example.com/s/ops');
    expect(text).toContain('Onboard the team "Payments"');
    expect(text).toContain('elastic nightshift owners report');
  });

  it('holds no key or token', () => {
    expect(text).not.toMatch(/api[_-]?key|token|secret|password/i);
  });
});
