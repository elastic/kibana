/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionUnderCheck } from './checked_action';
import type { ResponseHandlingFinding } from './response_findings';
import { MAX_REQUESTS } from './checked_action';
import { errorMessage } from '../../emulator/schema/error_message';

export const checkBoundary = async ({
  action,
  inputs,
  open,
  baselineOf,
}: ActionUnderCheck): Promise<ResponseHandlingFinding[]> => {
  const messages = new Set<string>();
  let skipped = false;
  for (const input of inputs) {
    const baseline = await baselineOf(input);
    if (baseline === undefined) {
      continue;
    }
    // An action that needs its fixture's `responses` keeps them, and only the responses they
    // don't cover are at the bounds; with none left, there's nothing to vary.
    if (baseline.allOverridden) {
      skipped = true;
      continue;
    }
    const { runAction, exceeded, emulator } = await open({
      sampling: 'boundary',
      overrides: baseline.overrides,
    });
    let failure: unknown;
    let failed = false;
    try {
      await runAction(action, input);
    } catch (error) {
      failed = true;
      failure = error;
    }
    if (exceeded()) {
      messages.add(`Sent more than ${MAX_REQUESTS} requests`);
    } else if (
      failed &&
      // The emulator refused a request the handler built from the response: the recorder's
      // domain, as the emulator can't tell a handler's bug from its own limits.
      !emulator.calls.some(({ token, status }) => !token && status >= 400)
    ) {
      messages.add(errorMessage(failure));
    }
  }
  return [
    ...[...messages].map((message): ResponseHandlingFinding => ({
      kind: 'boundary-failure',
      action,
      message,
    })),
    ...(skipped ? [{ kind: 'check-skipped' as const, action, check: 'boundary' as const }] : []),
  ];
};
