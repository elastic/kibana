/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { monaco } from '@kbn/monaco';
import {
  isCursorDirectlyUnderSettings,
  markDeprecatedSettingsKey,
} from './mark_deprecated_settings_key';

const DEPRECATED = monaco.languages.CompletionItemTag.Deprecated;

/** A model and cursor position for `yamlWithCursor`, where `|` marks the cursor. */
const atCursor = (yamlWithCursor: string) => {
  const lines = yamlWithCursor.split('\n');
  const lineNumber = lines.findIndex((line) => line.includes('|')) + 1;
  const column = lines[lineNumber - 1].indexOf('|') + 1;
  const model = { getLineContent: (n: number) => lines[n - 1].replace('|', '') };
  return { model, position: { lineNumber, column } };
};

const isUnderSettings = (yamlWithCursor: string): boolean => {
  const { model, position } = atCursor(yamlWithCursor);
  return isCursorDirectlyUnderSettings(model, position);
};

describe('isCursorDirectlyUnderSettings', () => {
  it.each([
    ['an empty new line after another setting', 'name: x\nsettings:\n  timeout: 5m\n  |\n'],
    ['a half-typed key after another setting', 'name: x\nsettings:\n  timeout: 5m\n  ti|\n'],
    ['a half-typed key as the first setting', 'name: x\nsettings:\n  ti|\n'],
    ['an empty settings block', 'name: x\nsettings:\n  |\n'],
    [
      'an empty line followed by more keys',
      'name: x\nsettings:\n  timeout: 5m\n  |\ntriggers: []\n',
    ],
    ['a different indentation width', 'name: x\nsettings:\n    timeout: 5m\n    ti|\n'],
    ['a comment between settings', 'name: x\nsettings:\n  # note\n  timeout: 5m\n  # more\n  |\n'],
    ['a blank line before the cursor', 'name: x\nsettings:\n  timeout: 5m\n\n  |\n'],
    ['a trailing comment on settings', 'name: x\nsettings: # run options\n  ti|\n'],
  ])('is true on %s', (_name, yaml) => {
    expect(isUnderSettings(yaml)).toBe(true);
  });

  it.each([
    ['a half-typed key inside concurrency', 'name: x\nsettings:\n  concurrency:\n    ti|\n'],
    ['an empty line inside concurrency', 'name: x\nsettings:\n  concurrency:\n    |\n'],
    ['a key of a step', 'name: x\nsteps:\n  - name: a\n    with:\n      ti|\n'],
    ['a key under another root key', 'name: x\nconsts:\n  ti|\n'],
    ['a key at the document root', 'name: x\nti|\n'],
    ['an empty root line', 'name: x\n|\n'],
    ['a key under a nested key named settings', 'name: x\nconsts:\n  settings:\n    ti|\n'],
    ['a root key that only starts with settings', 'name: x\nsettings_extra:\n  ti|\n'],
  ])('is false on %s', (_name, yaml) => {
    expect(isUnderSettings(yaml)).toBe(false);
  });
});

describe('markDeprecatedSettingsKey', () => {
  const suggestion = (label: string | { label: string }): monaco.languages.CompletionItem => ({
    label,
    kind: monaco.languages.CompletionItemKind.Property,
    insertText: 'timezone: ',
    range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 },
  });

  it('tags timezone as deprecated', () => {
    expect(markDeprecatedSettingsKey(suggestion('timezone')).tags).toEqual([DEPRECATED]);
  });

  it('tags a label given as an object', () => {
    expect(markDeprecatedSettingsKey(suggestion({ label: 'timezone' })).tags).toEqual([DEPRECATED]);
  });

  it('keeps the other fields and tags of the suggestion', () => {
    const result = markDeprecatedSettingsKey({
      ...suggestion('timezone'),
      tags: [],
      sortText: 'a',
    });

    expect(result).toMatchObject({ label: 'timezone', insertText: 'timezone: ', sortText: 'a' });
  });

  it('does not tag the settings that still work', () => {
    expect(markDeprecatedSettingsKey(suggestion('timeout')).tags).toBeUndefined();
  });
});
