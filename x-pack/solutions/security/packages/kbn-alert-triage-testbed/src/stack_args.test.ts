/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { stackConfigFrom } from './stack_args';

describe('stackConfigFrom', () => {
  const given = ['replay', '--es', 'http://localhost:9201', '--kibana', 'http://localhost:5611'];

  it('reads the stack from the flags', () => {
    expect(stackConfigFrom(given, {})).toMatchObject({
      esUrl: 'http://localhost:9201',
      kibanaUrl: 'http://localhost:5611',
      user: 'elastic',
    });
  });

  it("refuses to fall back to localhost:9200 when a flag is missing, because that can be another worktree's cluster", () => {
    expect(() => stackConfigFrom(['replay'], {})).toThrow('--es and --kibana must be given');
    expect(() => stackConfigFrom(['--es', 'http://localhost:9201'], {})).toThrow(
      '--kibana must be given'
    );
    expect(() => stackConfigFrom(['--kibana', 'http://localhost:5611'], {})).toThrow(
      '--es must be given'
    );
  });

  it('does not take the next flag as the value of a flag, which is what an unsplit shell variable produces', () => {
    expect(() => stackConfigFrom(['--es', '--kibana', 'http://localhost:5611'], {})).toThrow(
      '--es must be given'
    );
    expect(() =>
      stackConfigFrom(['--es http://localhost:9201 --kibana http://localhost:5611'], {})
    ).toThrow('--es and --kibana must be given');
  });

  it('takes the credentials from the flags and the environment', () => {
    expect(
      stackConfigFrom([...given, '--user', 'u', '--password', 'p'], { ES_API_KEY: 'k' })
    ).toMatchObject({ user: 'u', password: 'p', apiKey: 'k' });
  });
});
