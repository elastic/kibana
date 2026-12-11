/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Path from 'path';
import { symptomTreeId } from '@kbn/nightshift-decision-trees';
import { internalTools } from '@kbn/agent-builder-common';
import {
  WIKI_ENTITY_TYPE_BUCKETS,
  WIKI_ENTITY_TYPES,
  type WikiEntityType,
} from '../../common/wiki';
import { WIKI_WORKSPACE_ROOT } from '../wiki/materialize';
import { toWikiKiId } from '../wiki/page_store';
import type { InvestigationToolCall } from '../decision_trees/accessed_trees';
import {
  DECISION_TREE_WORKSPACE_ROOT,
  MONITORS_INDEX_FILENAME,
} from '../decision_trees/materialize';
import { MEMORY_WORKSPACE_ROOT } from '../memory/materialize';
import { isCanonicalMemoryId, slugFromMemoryId, toMemoryKiId } from '../memory/page_store';
import { SANDBOX_BASH_TOOL_ID } from '../tools/sandbox_bash/tool';
import { SANDBOX_VIEW_FILE_TOOL_ID } from '../tools/sandbox_bash/view_file_tool';
import {
  stepsFromRound,
  type InvestigationTranscriptStep,
  type RawRoundResult,
} from './round_loader';
import {
  extractScriptReadPaths,
  extractSegmentVerb,
  FILE_TOOL_IDS,
  PATH_TOKEN_RE,
  splitBashSegmentsWithCwd,
} from './seeded_filter';

export interface WorkspaceReadsSummary {
  /** Canonical Wiki page IDs (`wiki_<entityType>_<slug>`) opened by the agent (excludes `README.md` / `INDEX.md`). */
  wikiIds: string[];
  /** Canonical Semantic Memory IDs (`memory_<slug>`) opened by the agent (excludes `README.md` / `.index.json`). */
  memoryIds: string[];
  /** Canonical Decision Tree IDs (`symptom:<slug>`) opened or edited by the agent (excludes `monitors.md`). */
  decisionTreeIds: string[];
  /** Whether the agent opened the catalog/index file of each store. */
  indexReads: {
    wikiIndex: boolean;
    memoryIndex: boolean;
    decisionTreeIndex: boolean;
  };
}

const BUCKET_TO_ENTITY_TYPE = new Map<string, WikiEntityType>(
  WIKI_ENTITY_TYPES.map((entityType) => [WIKI_ENTITY_TYPE_BUCKETS[entityType], entityType])
);

const BASH_DECISION_TREE_FILE_RE =
  /(?:^|\/)decision_tree_([a-z0-9][a-z0-9-]*)\.md(?=$|[^a-z0-9-])/g;
const BASH_QUOTED_STRING_RE = /'[^']*'|"(?:[^"\\]|\\.)*"/g;
const BASH_UNQUOTED_STDOUT_REDIRECT_RE = /(?:^|[^\d&>])(?:1|&)?>>?\|?\s*(?!&)(?!\/dev\/stdout\b)/;
const SCRIPT_INTERPRETER_VERBS = new Set<string>(['python', 'python3', 'node', 'perl', 'ruby']);

// Commands whose arguments are never read and printed as file contents to stdout (including metadata-only/existence checks).
const NON_FILE_READING_VERBS = new Set<string>([
  'echo',
  'printf',
  'tee',
  'rm',
  'mv',
  'cp',
  'touch',
  'mkdir',
  'rmdir',
  'ln',
  'chmod',
  'chown',
  'chgrp',
  'truncate',
  'dd',
  'install',
  'mktemp',
  'cd',
  'export',
  'unset',
  'true',
  'false',
  'sleep',
  'kill',
  'pkill',
  'curl',
  'wget',
  'ls',
  'stat',
  'file',
  'test',
  '[',
  '[[',
  'find',
  'du',
  'wc',
  'md5sum',
  'sha1sum',
  'sha256sum',
  'cksum',
  'basename',
  'dirname',
  'realpath',
  'readlink',
]);

interface MutableReads {
  wikiIds: Set<string>;
  memoryIds: Set<string>;
  decisionTreeIds: Set<string>;
  wikiIndex: boolean;
  memoryIndex: boolean;
  decisionTreeIndex: boolean;
}

const recordDecisionTreeFileMatches = (rawText: string, acc: MutableReads): void => {
  BASH_DECISION_TREE_FILE_RE.lastIndex = 0;
  let match = BASH_DECISION_TREE_FILE_RE.exec(rawText);
  while (match) {
    const slug = match[1];
    if (!slug.endsWith('-')) {
      acc.decisionTreeIds.add(symptomTreeId(slug));
    }
    match = BASH_DECISION_TREE_FILE_RE.exec(rawText);
  }
};

const recordResolvedFilePath = (
  rawPath: string,
  acc: MutableReads,
  options?: { allowWikiAndMemory?: boolean; baseDir?: string }
): void => {
  const allowWikiAndMemory = options?.allowWikiAndMemory ?? true;
  const resolved = Path.posix.resolve(options?.baseDir ?? '/workspace', rawPath);

  if (resolved.startsWith(`${WIKI_WORKSPACE_ROOT}/`)) {
    if (!allowWikiAndMemory) {
      return;
    }
    const relative = resolved.slice(`${WIKI_WORKSPACE_ROOT}/`.length);
    if (relative.toUpperCase() === 'INDEX.MD') {
      acc.wikiIndex = true;
      return;
    }
    if (relative.toUpperCase() === 'README.MD') {
      return;
    }
    const parts = relative.split('/');
    if (parts.length === 2 && parts[1].toLowerCase().endsWith('.md')) {
      const entityType = BUCKET_TO_ENTITY_TYPE.get(parts[0].toLowerCase());
      const rawSlug = parts[1].slice(0, -'.md'.length);
      if (entityType && rawSlug.length > 0) {
        acc.wikiIds.add(toWikiKiId(entityType, rawSlug));
      }
    }
    return;
  }

  if (resolved.startsWith(`${MEMORY_WORKSPACE_ROOT}/`)) {
    if (!allowWikiAndMemory) {
      return;
    }
    const relative = resolved.slice(`${MEMORY_WORKSPACE_ROOT}/`.length);
    if (relative === '.index.json') {
      acc.memoryIndex = true;
      return;
    }
    if (relative.toUpperCase() === 'README.MD' || relative.includes('/')) {
      return;
    }
    if (relative.toLowerCase().endsWith('.md')) {
      const rawSlug = relative.slice(0, -'.md'.length);
      const id = toMemoryKiId(rawSlug);
      if (isCanonicalMemoryId(id) && slugFromMemoryId(id) === rawSlug) {
        acc.memoryIds.add(id);
      }
    }
    return;
  }

  if (resolved.startsWith(`${DECISION_TREE_WORKSPACE_ROOT}/`)) {
    const relative = resolved.slice(`${DECISION_TREE_WORKSPACE_ROOT}/`.length);
    if (relative.toLowerCase() === MONITORS_INDEX_FILENAME) {
      acc.decisionTreeIndex = true;
      return;
    }
  }

  recordDecisionTreeFileMatches(rawPath, acc);
};

const isInPlaceEditSegment = (verb: string, unquotedSegment: string): boolean => {
  if (verb !== 'sed' && verb !== 'perl') {
    return false;
  }
  for (const token of unquotedSegment.split(/\s+/)) {
    if (token === '--in-place' || token.startsWith('--in-place=')) {
      return true;
    }
    if (/^-[a-zA-Z]*i[a-zA-Z]*$/.test(token)) {
      return true;
    }
  }
  return false;
};

const recordBashCommandReads = (
  command: string,
  acc: MutableReads,
  workingDirectory?: string,
  treeReadsOnly = false
): void => {
  // Decision tree attribution includes both reads and edits anywhere in the command, unless the
  // caller wants only the trees that a reading command (not `ls`, `stat`, an edit) names.
  if (!treeReadsOnly) {
    recordDecisionTreeFileMatches(command, acc);
  }

  for (const { segment, cwd, scriptBody } of splitBashSegmentsWithCwd(command, workingDirectory)) {
    if (scriptBody) {
      for (const readPath of extractScriptReadPaths(scriptBody)) {
        recordResolvedFilePath(readPath, acc, { baseDir: cwd });
      }
    }

    const unquoted = segment.replace(BASH_QUOTED_STRING_RE, '');
    if (BASH_UNQUOTED_STDOUT_REDIRECT_RE.test(unquoted)) {
      continue;
    }
    const verb = extractSegmentVerb(segment);
    if (!verb || NON_FILE_READING_VERBS.has(verb) || isInPlaceEditSegment(verb, unquoted)) {
      continue;
    }

    if (SCRIPT_INTERPRETER_VERBS.has(verb)) {
      for (const readPath of extractScriptReadPaths(segment)) {
        recordResolvedFilePath(readPath, acc, { baseDir: cwd });
      }
      continue;
    }

    const tokens = segment.match(PATH_TOKEN_RE) ?? [];
    for (const token of tokens) {
      if (token.startsWith('-')) {
        continue;
      }
      const lower = token.toLowerCase();
      if (lower.endsWith('.md') || lower.endsWith('.index.json')) {
        recordResolvedFilePath(token, acc, { baseDir: cwd });
      }
    }
  }
};

/**
 * Extracts canonical IDs of Wiki pages, Semantic Memories, and Decision Trees whose contents
 * the investigator actually saw (`opened_ids` impressions).
 *
 * Failed tool calls (`step.isError === true` or non-zero bash exit code) and write-only operations
 * are excluded so a failed read or blind overwrite never counts as an impression.
 *
 * With `treeReadsOnly`, a Decision Tree counts only when a command that reads files names it, so
 * `ls -l`, `stat` and in-place edits of a tree no longer count as opening it.
 */
export const extractWorkspaceReads = (
  steps: readonly InvestigationTranscriptStep[],
  options: { treeReadsOnly?: boolean } = {}
): WorkspaceReadsSummary => {
  const acc: MutableReads = {
    wikiIds: new Set<string>(),
    memoryIds: new Set<string>(),
    decisionTreeIds: new Set<string>(),
    wikiIndex: false,
    memoryIndex: false,
    decisionTreeIndex: false,
  };

  for (const step of steps) {
    if (step.kind !== 'tool' || step.isError) {
      continue;
    }

    const { toolId, params } = step;
    const filePath = params.file_path ?? params.path;
    if (FILE_TOOL_IDS.has(toolId) && typeof filePath === 'string') {
      recordResolvedFilePath(filePath, acc, {
        allowWikiAndMemory:
          toolId === SANDBOX_VIEW_FILE_TOOL_ID || toolId === internalTools.readFile,
      });
      continue;
    }

    if (
      (toolId === SANDBOX_BASH_TOOL_ID || toolId.endsWith('bash')) &&
      typeof params.command === 'string'
    ) {
      const workingDirectory =
        typeof params.working_directory === 'string' ? params.working_directory : undefined;
      recordBashCommandReads(params.command, acc, workingDirectory, options.treeReadsOnly);
    }
  }

  return {
    wikiIds: [...acc.wikiIds],
    memoryIds: [...acc.memoryIds],
    decisionTreeIds: [...acc.decisionTreeIds],
    indexReads: {
      wikiIndex: acc.wikiIndex,
      memoryIndex: acc.memoryIndex,
      decisionTreeIndex: acc.decisionTreeIndex,
    },
  };
};

/**
 * Convenience wrapper that normalizes `InvestigationToolCall[]` (including any attached results
 * so error calls are excluded) and extracts workspace reads.
 */
export const extractWorkspaceReadsFromToolCalls = (
  toolCalls: readonly InvestigationToolCall[]
): WorkspaceReadsSummary =>
  extractWorkspaceReads(
    stepsFromRound(
      toolCalls.map((call) => ({
        type: 'tool_call',
        tool_id: call.tool_id ?? 'unknown_tool',
        tool_call_id: call.tool_call_id,
        params: call.params ?? {},
        results: call.results as RawRoundResult[] | undefined,
      }))
    )
  );
