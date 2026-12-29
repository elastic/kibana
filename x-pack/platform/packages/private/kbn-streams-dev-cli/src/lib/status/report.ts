/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';
import type { CheckResult, CheckState } from '../platform';

/** A titled group of checks in the status report. */
export interface StatusSection {
  title: string;
  checks: CheckResult[];
}

const SYMBOLS: Readonly<Record<CheckState, string>> = {
  ok: '✔',
  warning: '!',
  missing: '✖',
};

const indent = (text: string, prefix: string): string =>
  text
    .split('\n')
    .map((line) => `${prefix}${line}`)
    .join('\n');

/**
 * Prints the report. Details of healthy checks (where each thing runs, on which port) are
 * shown with `--verbose`; details and fixes of unhealthy ones always are.
 */
export const printStatusReport = (
  sections: StatusSection[],
  { log, verbose }: { log: ToolingLog; verbose: boolean }
): void => {
  for (const { title, checks } of sections) {
    if (checks.length === 0) {
      continue;
    }
    log.write('');
    log.write(title);
    for (const { state, label, detail, fix } of checks) {
      log.write(`  ${SYMBOLS[state]} ${label}`);
      if (detail && (verbose || state !== 'ok')) {
        log.write(indent(detail, '      '));
      }
      if (fix && state !== 'ok') {
        log.write(indent(`→ ${fix}`, '      '));
      }
    }
  }
  log.write('');
};

/** Whether anything in the report keeps the deployment from working. */
export const hasMissing = (sections: StatusSection[]): boolean =>
  sections.some(({ checks }) => checks.some(({ state }) => state === 'missing'));
