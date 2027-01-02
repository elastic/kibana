/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DeclarativeSpecCheck } from './check_declarative_spec';
import { dropRefused, fallbackTest } from './drop_refused';
import type { PortedAction } from './port_action';

const readAction = (url: string) =>
  ({ declarative: { scope: 'read', request: { method: 'GET', url } } }) as unknown as PortedAction;

const actions = { bad: readAction('https://x.test/bad'), good: readAction('https://x.test/good') };

describe('dropRefused', () => {
  it('drops a refused action whose copy is the test, and tests with another', () => {
    const check = jest.fn((test, checked): DeclarativeSpecCheck => {
      const errors = [
        ...('bad' in checked ? ['actions.bad.request.url: refused'] : []),
        ...(test.request.url.endsWith('/bad') ? ['test.request.url: refused'] : []),
      ];
      return errors.length > 0
        ? { valid: false, error: errors.join(', ') }
        : { valid: true, actions: Object.keys(checked) };
    });

    const port = dropRefused({ actions, skippedActions: {}, test: fallbackTest(actions), check });

    expect(Object.keys(port.actions)).toEqual(['good']);
    expect(port.skippedActions.bad.reason).toContain('actions.bad.request.url: refused');
    expect(port.skipped).toBeUndefined();
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('goes without a test when the parser refuses the last one it can make', () => {
    const port = dropRefused({
      actions,
      skippedActions: {},
      test: fallbackTest(actions),
      check: ({ request }, checked) =>
        request.url.startsWith('https://x.test')
          ? { valid: false, error: 'test.request.url: refused' }
          : { valid: true, actions: Object.keys(checked) },
    });

    expect(port.skipped?.code).toBe('no_test_request');
    expect(Object.keys(port.actions)).toEqual(['bad', 'good']);
  });

  it('still drops a refused action when the connector has no test', () => {
    const port = dropRefused({
      actions,
      skippedActions: {},
      test: undefined,
      check: (_test, checked) =>
        'bad' in checked
          ? { valid: false, error: 'actions.bad.request.url: refused' }
          : { valid: true, actions: Object.keys(checked) },
    });

    expect(Object.keys(port.actions)).toEqual(['good']);
    expect(port.skippedActions.bad.reason).toContain('actions.bad.request.url: refused');
    expect(port.skipped?.code).toBe('no_test_request');
  });

  it('throws when the parser names neither an action nor the test', () => {
    expect(() =>
      dropRefused({
        actions,
        skippedActions: {},
        test: fallbackTest(actions),
        check: () => ({ valid: false, error: 'metadata.id: refused' }),
      })
    ).toThrow('metadata.id: refused');
  });
});
