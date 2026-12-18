/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolingLog, ToolingLogCollectingWriter } from '@kbn/tooling-log';
import { hasMissing, printStatusReport } from './report';
import type { StatusSection } from './report';

const SECTIONS: StatusSection[] = [
  {
    title: 'Services',
    checks: [
      { state: 'ok', label: 'Elasticsearch', detail: 'https://localhost:9200', fix: 'unused' },
      { state: 'missing', label: 'Kibana', detail: 'does not answer', fix: 'pnpm serverless-oblt' },
    ],
  },
  { title: 'Empty', checks: [] },
];

const print = (verbose: boolean): string => {
  const log = new ToolingLog();
  const writer = new ToolingLogCollectingWriter();
  log.setWriters([writer]);
  printStatusReport(SECTIONS, { log, verbose });
  return writer.messages.join('\n');
};

describe('printStatusReport', () => {
  it('always shows the detail and fix of what is not healthy', () => {
    const output = print(false);

    expect(output).toContain('✖ Kibana');
    expect(output).toContain('does not answer');
    expect(output).toContain('→ pnpm serverless-oblt');
  });

  it('shows where healthy things run only when verbose, and never their fix', () => {
    expect(print(false)).not.toContain('https://localhost:9200');
    expect(print(true)).toContain('https://localhost:9200');
    expect(print(true)).not.toContain('unused');
  });

  it('leaves out sections with nothing to report', () => {
    expect(print(true)).not.toContain('Empty');
  });
});

describe('hasMissing', () => {
  it('is true only when something is missing; warnings do not count', () => {
    expect(hasMissing(SECTIONS)).toBe(true);
    expect(hasMissing([{ title: 'a', checks: [{ state: 'warning', label: 'b' }] }])).toBe(false);
  });
});
