/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import Path from 'path';
import { createHash } from 'crypto';

const ASSETS_DIR = Path.resolve(__dirname, '../../../assets');

/** Absolute path of a file shipped in the package's `assets` directory. */
export const assetPath = (...segments: string[]): string => Path.join(ASSETS_DIR, ...segments);

/**
 * Reads a manifest template and fills in its `__NAME__` placeholders. A placeholder without
 * a value is an error, so a template can never be applied half-rendered.
 */
export const renderManifest = (
  relativePath: string,
  values: Readonly<Record<string, string>>
): string => {
  const template = Fs.readFileSync(assetPath(relativePath), 'utf8');
  return template.replace(/__([A-Z0-9_]+)__/g, (_placeholder, name: string) => {
    const value = values[name];
    if (value === undefined) {
      throw new Error(`${relativePath}: no value for placeholder __${name}__`);
    }
    return value;
  });
};

/** Indents a multi-line value so it can be dropped into a YAML block scalar. */
export const indentBlock = (text: string, spaces: number): string =>
  text
    .trimEnd()
    .split('\n')
    .map((line) => `${' '.repeat(spaces)}${line}`)
    .join('\n');

/**
 * A short digest of configuration, put on a pod template as an annotation. Pods do not
 * restart when a ConfigMap they mount changes, but they do when their template changes.
 */
export const configChecksum = (...parts: string[]): string =>
  createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16);
