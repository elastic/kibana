/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isEqual } from 'lodash';
import type { DeclarativeSpecCheck } from './check_declarative_spec';
import { classifyReason } from './classify_reason';
import type { PortedAction } from './port_action';
import type { Skipped } from './port_actions';
import type { ConnectorPort } from './port_connector';
import type { DeclarativeRequest } from './to_request';

/** The request that tests a declarative connector. */
export interface DeclarativeTest {
  description?: string;
  request: DeclarativeRequest;
}

/** Stands in for the test a connector has none of, so the parser still checks its actions. */
const PLACEHOLDER_TEST: DeclarativeTest = {
  request: { method: 'GET', url: 'https://example.com' },
};

type PortedActions = Record<string, PortedAction>;

const refused = (message: string): Skipped => {
  const reason = `Kibana's parser refuses it: ${message.replace(/^Declarative connector definition is invalid: /, '')}`;
  return { reason, code: classifyReason(reason) };
};

/** A test that calls the first read action that needs no input. */
export const fallbackTest = (actions: PortedActions): DeclarativeTest | undefined => {
  const fallback = Object.entries(actions).find(
    ([, { declarative }]) =>
      declarative.scope === 'read' && !JSON.stringify(declarative.request).includes('input.')
  );
  if (!fallback) {
    return undefined;
  }
  const request = structuredClone(fallback[1].declarative.request);
  delete request.response;
  return { description: `Calls ${fallback[0]}.`, request };
};

/**
 * Leaves out the actions Kibana's parser refuses, with its reason, until it accepts the rest. Every
 * round drops an action or changes the test, so it ends.
 */
export const dropRefused = ({
  check,
  ...port
}: {
  readonly actions: PortedActions;
  readonly skippedActions: Record<string, Skipped>;
  readonly test: DeclarativeTest | undefined;
  readonly check: (test: DeclarativeTest, actions: PortedActions) => DeclarativeSpecCheck;
}): ConnectorPort => {
  const actions = { ...port.actions };
  const skippedActions = { ...port.skippedActions };
  let { test } = port;
  for (;;) {
    if (Object.keys(actions).length === 0) {
      return { actions, skippedActions, skipped: { reason: 'no action is portable' } };
    }
    const result = check(test ?? PLACEHOLDER_TEST, actions);
    if (result.valid) {
      return {
        actions,
        skippedActions,
        ...(!test && {
          skipped: {
            reason:
              "no test request: the test handler isn't portable, and every read action needs an input",
            code: 'no_test_request',
          },
        }),
      };
    }
    const { error } = result;
    const name = /Action "([^"]+)"/.exec(error)?.[1] ?? /actions\.([^.\s:]+)\./.exec(error)?.[1];
    // A test copied from an action is refused with it, so the action goes first.
    if (name !== undefined && name !== 'test' && actions[name]) {
      skippedActions[name] = refused(error);
      delete actions[name];
    } else if (test && (name === 'test' || /(^|[\s,])test\./.test(error))) {
      const next = fallbackTest(actions);
      test = isEqual(next, test) ? undefined : next;
    } else {
      throw new Error(error);
    }
  }
};
