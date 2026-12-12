/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Path from 'node:path';

import type { SerializedError, TestCase, TestModule, TestSuite } from 'vitest/node';
import { REPO_ROOT } from '@kbn/repo-info';

/** Collects enclosing `describe` titles from outermost to innermost for a Vitest `TestCase`. */
export const getAncestorTitles = (testCase: TestCase): string[] => {
  const titles: string[] = [];
  let parent: TestSuite | TestModule = testCase.parent;
  while (parent.type === 'suite') {
    titles.unshift(parent.name);
    parent = parent.parent;
  }
  return titles;
};

/** Formats a Vitest serialized error into a single message + stack string. */
export const formatSerializedError = (error: SerializedError): string => {
  const message = error.message ?? String(error);
  const stack = error.stack;
  if (!stack) {
    return message;
  }
  return stack.includes(message) ? stack : `${message}\n${stack}`;
};

/** Returns a formatted command line string matching Kibana's JUnit report conventions. */
export const prettifyCommandLine = (argv: string[]): string =>
  argv
    .map((arg, index) => {
      if (index === 0) {
        return Path.basename(arg);
      }
      if (Path.isAbsolute(arg) && arg.startsWith(REPO_ROOT)) {
        return Path.relative(REPO_ROOT, arg);
      }
      return arg;
    })
    .join(' ');
