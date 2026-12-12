/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createFlagError } from '@kbn/dev-cli-errors';
import type { HtmlSourceFormat, MarkdownSourceFormat, ProtocolFormat } from './manifest';
import {
  htmlSourceFormatSchema,
  markdownSourceFormatSchema,
  protocolSourceFormatSchema,
  SOURCE_NAME_PATTERN,
} from './manifest';

/** Splits a `name=value` flag, such as `--source v2=https://…`, at its first `=`. */
export const parseNamed = (option: string, flag: string, value: string): [string, string] => {
  const separator = flag.indexOf('=');
  if (separator < 1) {
    throw createFlagError(`--${option} must look like name=${value}, got "${flag}"`);
  }
  const name = flag.slice(0, separator);
  if (!SOURCE_NAME_PATTERN.test(name)) {
    throw createFlagError(
      `--${option} source names are lowercase snake_case, such as v2 or users_v1, since the snapshot file takes the name; got "${name}"`
    );
  }
  return [name, flag.slice(separator + 1)];
};

/** Reads a `--format name=format` flag, for the formats that can't be told from the document. */
export const parseFormat = (
  flag: string
): [string, MarkdownSourceFormat | HtmlSourceFormat | ProtocolFormat] => {
  const [name, format] = parseNamed('format', flag, 'format');
  const options = [
    ...markdownSourceFormatSchema.options,
    ...htmlSourceFormatSchema.options,
    ...protocolSourceFormatSchema.options,
  ];
  const parsed = markdownSourceFormatSchema
    .or(htmlSourceFormatSchema)
    .or(protocolSourceFormatSchema)
    .safeParse(format);
  if (!parsed.success) {
    throw createFlagError(`--format takes ${options.join(', ')}, got "${format}"`);
  }
  return [name, parsed.data];
};

/**
 * Adds repeated `--pages name=prefix`, `--endpoint name=url` and `--tool name=url` flags up to one
 * list per source.
 */
export const groupByName = (
  option: string,
  value: string,
  flags: readonly string[]
): Record<string, string[]> => {
  const groups: Record<string, string[]> = {};
  for (const flag of flags) {
    const [name, item] = parseNamed(option, flag, value);
    groups[name] = [...(groups[name] ?? []), item];
  }
  return groups;
};
