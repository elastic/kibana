/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** @typedef {import("eslint").Rule.RuleModule} Rule */

/**
 * Keeps keyboard shortcuts behind `core.hotkeys` (`@kbn/core-hotkeys-browser`) by reporting the ways
 * of listening for key presses on the page:
 *
 * - `addEventListener('keydown' | 'keyup' | 'keypress', ...)` on `window`, `document`,
 *   `document.body` or `document.documentElement`
 * - `useEvent('keydown', ...)` from `react-use`, which listens on the window unless it is given
 *   another target
 *
 * Listeners on an element are not reported: an element that handles its own keys is not a shortcut.
 *
 * Importing the libraries that shortcuts used to be built with is restricted by
 * `no-restricted-imports` (see `.oxlint/hotkeys.mts`), which cannot look at calls like these.
 */

const KEYBOARD_EVENTS = new Set(['keydown', 'keyup', 'keypress']);

/** The objects that receive every key press on the page. */
const PAGE_TARGETS = new Set([
  'window',
  'globalThis',
  'document',
  'document.body',
  'document.documentElement',
]);

/** `react-use`'s `useEvent(name, handler, target = window)`. */
const EVENT_HOOKS = new Set(['useEvent']);

/** `a.b.c` for a chain of plain property accesses, or `undefined` for anything else. */
const getPath = (node) => {
  if (node.type === 'Identifier') {
    return node.name;
  }
  if (node.type === 'MemberExpression' && !node.computed && node.property.type === 'Identifier') {
    const objectPath = getPath(node.object);
    return objectPath === undefined ? undefined : `${objectPath}.${node.property.name}`;
  }
};

/** Whether `node` is the window, the document, or its root elements, however it is reached. */
const isPageTarget = (node) => {
  const path = getPath(node);
  if (path === undefined) {
    return false;
  }
  // `window.document.body` is `document.body`.
  const normalized = path.replace(/^(?:window|globalThis)\.(?=.)/, '');
  return PAGE_TARGETS.has(normalized);
};

/** The name of an event given as a string, or `undefined` if it is not known when linting. */
const getEventName = (node) => {
  if (!node) {
    return undefined;
  }
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis[0].value.cooked ?? undefined;
  }
};

/**
 * Event names are case sensitive in the DOM, so `'keyDown'` never fires. It is reported all the
 * same: someone wrote it to listen for keys.
 */
const isKeyboardEvent = (node) => KEYBOARD_EVENTS.has(getEventName(node)?.toLowerCase());

/** @type {Rule} */
module.exports = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      keyboardListener:
        'Do not listen for keyboard events on the page. Register the shortcut through core.hotkeys (@kbn/core-hotkeys-browser) instead, so that it is scoped and can be found and possibly remapped by users.',
    },
  },
  createOnce(context) {
    return {
      CallExpression(node) {
        const { callee } = node;
        const [first, , target] = node.arguments;

        if (!isKeyboardEvent(first)) {
          return;
        }

        const isListenerOnPage =
          callee.type === 'MemberExpression' &&
          !callee.computed &&
          callee.property.type === 'Identifier' &&
          callee.property.name === 'addEventListener' &&
          isPageTarget(callee.object);

        // `useEvent` listens on the window unless it is given another target.
        const isHookOnPage =
          callee.type === 'Identifier' &&
          EVENT_HOOKS.has(callee.name) &&
          (target === undefined || isPageTarget(target));

        if (isListenerOnPage || isHookOnPage) {
          context.report({ node, messageId: 'keyboardListener' });
        }
      },
    };
  },
};
