/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import investigatorInstructions from '../../../agents/investigation/instructions/investigator.md.text';
import decisionTreesInstructions from '../../../agents/investigation/instructions/decision_trees.text';
import knowledgeWikiInstructions from '../../../agents/investigation/instructions/knowledge_wiki.text';
import responseStyleInstructions from '../../../agents/investigation/instructions/response_style.md.text';
import semanticMemoryInstructions from '../../../agents/investigation/instructions/semantic_memory.text';
import {
  CONNECTOR_MANIFEST_GUIDES,
  CONNECTOR_MANIFEST_INTRO,
  SANDBOX_BASH_TOOL_DESCRIPTION,
} from '../../../tools/sandbox_bash/agent_guidance';
import {
  CONNECTOR_DOCS,
  CONNECTOR_MANIFEST_PATH,
} from '../../../tools/sandbox_bash/connector_docs';

export interface AgentText {
  /** Where the agent reads it, for explanations. */
  source: string;
  text: string;
}

/** The guidance we write that the investigation agent reads. */
export const OUR_AGENT_TEXT: readonly AgentText[] = [
  { source: 'investigator instructions', text: investigatorInstructions },
  { source: 'decision tree instructions', text: decisionTreesInstructions },
  { source: 'wiki instructions', text: knowledgeWikiInstructions },
  { source: 'semantic memory instructions', text: semanticMemoryInstructions },
  { source: 'response style instructions', text: responseStyleInstructions },
  { source: 'nightshift_sandbox_bash description', text: SANDBOX_BASH_TOOL_DESCRIPTION },
  {
    source: CONNECTOR_MANIFEST_PATH,
    text: [...CONNECTOR_MANIFEST_INTRO, ...CONNECTOR_MANIFEST_GUIDES].join('\n'),
  },
  ...CONNECTOR_DOCS.map(({ path, content }) => ({ source: path, text: content })),
];

/** Shortest name worth looking up; shorter ones match too much by chance. */
const MIN_NAME_LENGTH = 3;

export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const codeSpanCache = new WeakMap<AgentText, string>();

/**
 * Code blocks and inline code: where a name is something to run, read or set, rather than a word
 * in prose.
 */
const codeSpans = (entry: AgentText): string => {
  const cached = codeSpanCache.get(entry);
  if (cached !== undefined) {
    return cached;
  }
  const blocks = entry.text.match(/```[\s\S]*?```/g) ?? [];
  const inline = entry.text.replace(/```[\s\S]*?```/g, '').match(/`[^`\n]{1,400}`/g) ?? [];
  const spans = [...blocks, ...inline].map((span) => span.replace(/^`+|`+$/g, '')).join('\n');
  codeSpanCache.set(entry, spans);
  return spans;
};

/**
 * The sources whose code mentions `name`. With `asCommand`, only where it is run as a command,
 * so `python` in "the `python` package" doesn't count for a missing `python` command. With
 * `asPath`, only the whole path or a directory of it, so `ref.md` isn't in `ref.md.bak`.
 */
export const findInText = (
  texts: readonly AgentText[],
  name: string,
  { asCommand = false, asPath = false }: { asCommand?: boolean; asPath?: boolean } = {}
): string[] => {
  if (name.length < MIN_NAME_LENGTH) {
    return [];
  }
  const word = escapeRegExp(name);
  const pattern = asCommand
    ? new RegExp(`(?:^|[|;&(]|\\$\\(|&&)\\s*${word}(?![A-Za-z0-9_.-])`, 'm')
    : new RegExp(`(?<![A-Za-z0-9_])${word}(?![A-Za-z0-9_${asPath ? '.-' : ''}])`);
  return texts.filter((entry) => pattern.test(codeSpans(entry))).map(({ source }) => source);
};

const WARNING_WORDS =
  /\b(?:reserved|never|avoid|not|no|don't|instead|cannot|can't|isn't|aren't)\b/i;

/**
 * The sources that warn about `word` in the clause that names it, such as "`first` and `last`
 * are reserved". A query that fails at a word our text only uses, such as `LIMIT`, isn't warned
 * about.
 */
export const findWarningsAbout = (texts: readonly AgentText[], word: string): string[] => {
  if (word.length < MIN_NAME_LENGTH) {
    return [];
  }
  const quoted = new RegExp(`\`${escapeRegExp(word)}\``, 'i');
  return texts
    .filter(({ text }) =>
      text.split(/[;\n]|\.\s/).some((clause) => quoted.test(clause) && WARNING_WORDS.test(clause))
    )
    .map(({ source }) => source);
};
