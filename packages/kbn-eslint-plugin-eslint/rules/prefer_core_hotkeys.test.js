/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const { RuleTester } = require('eslint');
const rule = require('../oxlint_plugin').rules.prefer_core_hotkeys;

const ruleTester = new RuleTester({
  parser: require.resolve('@typescript-eslint/parser'),
  parserOptions: {
    sourceType: 'module',
    ecmaVersion: 2022,
    ecmaFeatures: { jsx: true },
  },
});

const listener = { messageId: 'keyboardListener' };

ruleTester.run('@kbn/eslint/prefer_core_hotkeys', rule, {
  valid: [
    // other events
    { code: "window.addEventListener('click', handler);" },
    { code: "window.addEventListener('resize', handler);" },
    // an element, not the page
    { code: "element.addEventListener('keydown', handler);" },
    { code: "ref.current.addEventListener('keydown', handler);" },
    { code: "this.window.addEventListener('keydown', handler);" },
    { code: "container.document.addEventListener('keydown', handler);" },
    // not known when linting
    { code: 'window.addEventListener(eventName, handler);' },
    { code: 'window.addEventListener(`key${kind}`, handler);' },
    { code: "window['addEventListener']('keydown', handler);" },
    // removing a listener is not adding one
    { code: "window.removeEventListener('keydown', handler);" },
    // `useEvent` for other events, or for another target
    { code: "useEvent('click', handler);" },
    { code: "useEvent('keydown', handler, ref.current);" },
    { code: "useEvent('keydown', handler, element);" },
    { code: "useDebounce('keydown', handler);" },
  ],

  invalid: [
    // where the page is reached from
    ...[
      'window',
      'document',
      'globalThis',
      'document.body',
      'document.documentElement',
      'window.document',
      'window.document.body',
      'globalThis.document',
    ].map((target) => ({
      code: `${target}.addEventListener('keydown', handler);`,
      errors: [listener],
    })),
    { code: "window?.addEventListener('keydown', handler);", errors: [listener] },

    // the keyboard events (`keydown` is covered above)
    ...['keyup', 'keypress'].map((event) => ({
      code: `window.addEventListener('${event}', handler);`,
      errors: [listener],
    })),
    {
      // never fires, but it was written to listen for keys
      code: "window.addEventListener('keyDown', handler);",
      errors: [listener],
    },
    {
      code: 'window.addEventListener(`keydown`, handler, { capture: true });',
      errors: [listener],
    },
    {
      code: `
        useEffect(() => {
          window.addEventListener('keydown', onKeyDown);
          return () => window.removeEventListener('keydown', onKeyDown);
        }, []);
      `,
      errors: [{ messageId: 'keyboardListener', line: 3 }],
    },

    // `useEvent` listens on the window unless it is given another target
    { code: "useEvent('keydown', handler);", errors: [listener] },
    { code: "useEvent('keyup', handler, window);", errors: [listener] },
    { code: "useEvent('keydown', handler, document);", errors: [listener] },
  ],
});
