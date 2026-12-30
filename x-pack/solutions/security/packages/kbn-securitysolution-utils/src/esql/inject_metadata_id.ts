/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ESQLAstQueryExpression, ESQLAstItem, ESQLFunction } from '@elastic/esql/types';
import {
  Parser,
  Builder,
  BasicPrettyPrinter,
  mutate,
  isColumn,
  isFunctionExpression,
} from '@elastic/esql';

/**
 * Metadata columns the ES|QL rule executor needs to build an alert from a row in one request:
 * `_id`, `_index` and `_version` for the alert id, `_source` for the event document.
 */
export const ESQL_SOURCE_METADATA_COLUMNS = ['_id', '_index', '_version', '_source'] as const;

export interface InjectMetadataColumnsOptions {
  /** Names upserted into `FROM ... METADATA` and appended to every KEEP. */
  metadataColumns: readonly string[];
  /**
   * Plain column names (runtime and alias fields) only appended to every KEEP, never to
   * METADATA. Without a KEEP they are already part of the output.
   */
  extraKeepColumns?: readonly string[];
}

/**
 * Injects `METADATA _id` into the FROM command of an ES|QL query and performs
 * best-effort fixups so `_id` survives through the pipeline.
 *
 * The caller is responsible for skipping aggregating queries — this function
 * transforms unconditionally.
 *
 * **What it does:**
 * 1. Upserts `METADATA _id` into FROM (no-op if already present).
 * 2. Appends `_id` to any KEEP command that would otherwise exclude it
 *    (including KEEP with wildcards — redundant but harmless).
 *
 * **When KEEP injection stops (conservatively):**
 * - `DROP _id` / `DROP _*` / any wildcard DROP — column removed
 * - `RENAME _id AS …` — column exists under a new name
 * - `EVAL _id = …` — metadata value overwritten
 *
 * **Examples:**
 * ```
 * "FROM logs*"                          → "FROM logs* METADATA _id"
 * "FROM logs* METADATA _index"          → "FROM logs* METADATA _index, _id"
 * "FROM logs* | KEEP host"              → "FROM logs* METADATA _id | KEEP host, _id"
 * "FROM logs* | KEEP host, _id"         → "FROM logs* METADATA _id | KEEP host, _id"  (no-op)
 * "FROM logs* METADATA _id"             → "FROM logs* METADATA _id"                    (no-op)
 * "FROM logs* | DROP _id | KEEP host"   → "FROM logs* METADATA _id | DROP _id | KEEP host"
 * "FROM logs* | KEEP agent.*"           → "FROM logs* METADATA _id | KEEP agent.*, _id"
 * ```
 *
 * DROP _id is intentionally left untouched — removing a user's explicit DROP
 * would be surprising. This remains an accepted limitation.
 */
export const injectMetadataId = (query: string): string =>
  injectMetadataColumns(query, { metadataColumns: ['_id'] });

/**
 * Generalisation of {@link injectMetadataId}: upserts every `metadataColumns` name into
 * `FROM ... METADATA` and appends the metadata names plus `extraKeepColumns` to every KEEP
 * command. Each name is tracked on its own, so `DROP _version` only stops the injection of
 * `_version` into the following KEEP commands while `_id` and `_source` keep being appended.
 * A wildcard DROP stops the injection of every name, as before.
 *
 * ```
 * "FROM logs* | KEEP host | DROP _version | KEEP host"
 *   → "FROM logs* METADATA _id, _index, _version, _source
 *      | KEEP host, _id, _index, _version, _source | DROP _version | KEEP host, _id, _index, _source"
 * ```
 */
export const injectMetadataColumns = (
  query: string,
  { metadataColumns, extraKeepColumns = [] }: InjectMetadataColumnsOptions
): string => {
  const { root } = Parser.parse(query);

  for (const name of metadataColumns) {
    mutate.commands.from.metadata.upsert(root, name);
  }

  // Best-effort: add the names to KEEP commands that would otherwise drop them.
  addColumnsToKeepCommands(root, [...metadataColumns, ...extraKeepColumns]);

  return BasicPrettyPrinter.print(root);
};

/**
 * Walks the pipeline and appends each name to the KEEP commands that don't already include it
 * (exact match only — wildcards like `*` or `_*` still get the name appended, which is
 * redundant but harmless).
 *
 * A name stops being appended from the first command where it may no longer be the original
 * value: `DROP <name>` / wildcard DROP, `RENAME <name> AS …`, `EVAL <name> = …`.
 *
 * Returns early without iterating if no KEEP command exists in the pipeline.
 */
function addColumnsToKeepCommands(root: ESQLAstQueryExpression, names: readonly string[]): void {
  if (!root.commands.some((cmd) => cmd.name === 'keep')) {
    return;
  }

  const liveNames = new Set(names);

  for (const cmd of root.commands) {
    if (liveNames.size === 0) {
      return;
    }

    if (cmd.name === 'drop') {
      if (hasWildcardColumn(cmd.args)) {
        return;
      }
      for (const name of liveNames) {
        if (hasColumn(cmd.args, name)) {
          liveNames.delete(name);
        }
      }
    }

    if (cmd.name === 'rename') {
      for (const name of liveNames) {
        if (hasRenameOf(cmd.args, name)) {
          liveNames.delete(name);
        }
      }
    }

    if (cmd.name === 'eval') {
      for (const name of liveNames) {
        if (hasAssignmentTo(cmd.args, name)) {
          liveNames.delete(name);
        }
      }
    }

    if (cmd.name === 'keep') {
      for (const name of liveNames) {
        if (!hasColumn(cmd.args, name)) {
          cmd.args.push(Builder.expression.column(name));
        }
      }
    }
  }
}

/**
 * Type guard that returns `true` when the node is a function expression whose
 * first argument is a column with the given name (e.g. `_id AS alias` or `_id = expr`).
 */
function isTargetingColumn(arg: ESQLAstItem, columnName: string): arg is ESQLFunction {
  return isFunctionExpression(arg) && isColumn(arg.args[0]) && arg.args[0].name === columnName;
}

function hasRenameOf(args: ESQLAstItem[], columnName: string): boolean {
  return args.some(
    (arg) => isTargetingColumn(arg, columnName) && (arg.name === 'as' || arg.name === '=')
  );
}

function hasAssignmentTo(args: ESQLAstItem[], columnName: string): boolean {
  return args.some((arg) => isTargetingColumn(arg, columnName) && arg.name === '=');
}

function hasColumn(args: readonly ESQLAstItem[], columnName: string): boolean {
  return args.some((arg) => isColumn(arg) && arg.name === columnName);
}

/**
 * Returns `true` when any column arg contains a wildcard (e.g. `_*`, `*`).
 * A wildcard could match any of the injected names, so injection stops conservatively.
 */
function hasWildcardColumn(args: readonly ESQLAstItem[]): boolean {
  return args.some((arg) => isColumn(arg) && arg.name.includes('*'));
}
