/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StepDescriptor } from './step_descriptor';
import type { TagId } from './tag_taxonomy';
import { isTagId, TAG_DEFINITIONS, TAG_IDS } from './tag_taxonomy';

/*
 * The browser's built-in Prompt API (`LanguageModel`): Gemini Nano in Chrome, Microsoft's model
 * in Edge. The DOM lib has no types for it yet, so the slice used here is declared locally.
 */
export type ModelAvailability = 'unavailable' | 'downloadable' | 'downloading' | 'available';

export interface PromptOptions {
  readonly responseConstraint?: object;
  readonly signal?: AbortSignal;
}

export interface ModelSession {
  prompt(input: string, options?: PromptOptions): Promise<string>;
  clone(options?: { signal?: AbortSignal }): Promise<ModelSession>;
  destroy(): void;
  readonly contextWindow?: number;
  measureContextUsage?(input: string): Promise<number>;
}

interface DownloadMonitor {
  addEventListener(
    type: 'downloadprogress',
    listener: (event: { readonly loaded: number }) => void
  ): void;
}

interface CreateOptions {
  readonly initialPrompts?: ReadonlyArray<{ role: 'system'; content: string }>;
  readonly expectedInputs?: ReadonlyArray<{ type: 'text'; languages: readonly string[] }>;
  readonly expectedOutputs?: ReadonlyArray<{ type: 'text'; languages: readonly string[] }>;
  readonly monitor?: (monitor: DownloadMonitor) => void;
  readonly signal?: AbortSignal;
}

interface LanguageModelApi {
  availability(options?: CreateOptions): Promise<ModelAvailability>;
  create(options?: CreateOptions): Promise<ModelSession>;
}

const getApi = (): LanguageModelApi | undefined =>
  (globalThis as { LanguageModel?: LanguageModelApi }).LanguageModel;

const LANGUAGE_OPTIONS = {
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
} as const;

const SYSTEM_PROMPT = [
  'You label the steps of an automation workflow with exactly one category each.',
  'Reply with JSON only. Categories:',
  ...TAG_IDS.map((id) => `- ${id}: ${TAG_DEFINITIONS[id]}`),
].join('\n');

const TAGS_SCHEMA = {
  type: 'object',
  properties: {
    tags: {
      type: 'array',
      items: {
        type: 'object',
        properties: { i: { type: 'integer' }, tag: { type: 'string', enum: [...TAG_IDS] } },
        required: ['i', 'tag'],
      },
    },
  },
  required: ['tags'],
} as const;

const SUMMARY_SCHEMA = {
  type: 'object',
  properties: { summary: { type: 'string', maxLength: 140 } },
  required: ['summary'],
} as const;

/** Why the model is or is not usable, read without starting a download. */
export const getModelAvailability = async (): Promise<ModelAvailability> => {
  const api = getApi();
  if (!api) return 'unavailable';
  try {
    return await api.availability(LANGUAGE_OPTIONS);
  } catch {
    return 'unavailable';
  }
};

/**
 * Starts the model. Call it from a click while the model is `downloadable`: the download needs
 * a user gesture. `onProgress` gets a fraction from 0 to 1 while it downloads.
 */
export const createModelSession = async ({
  onProgress,
  signal,
}: {
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}): Promise<ModelSession> => {
  const api = getApi();
  if (!api) throw new Error('The browser has no on-device model');
  return api.create({
    ...LANGUAGE_OPTIONS,
    initialPrompts: [{ role: 'system', content: SYSTEM_PROMPT }],
    signal,
    monitor: (monitor) =>
      monitor.addEventListener('downloadprogress', (event) => onProgress?.(event.loaded)),
  });
};

const parseJson = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
};

/** Tags one batch. Steps the model leaves out, or labels with something else, are left out. */
export const tagStepBatch = async (
  base: ModelSession,
  batch: readonly StepDescriptor[],
  signal?: AbortSignal
): Promise<Map<string, TagId>> => {
  const session = await base.clone({ signal });
  try {
    const lines = batch.map((descriptor, index) => `${index}. ${descriptor.text}`);
    const raw = await session.prompt(
      `Label each step. Answer with {"tags":[{"i":<number>,"tag":<category>}]}.\n${lines.join(
        '\n'
      )}`,
      { responseConstraint: TAGS_SCHEMA, signal }
    );
    const parsed = parseJson(raw) as { tags?: Array<{ i?: unknown; tag?: unknown }> } | undefined;
    const result = new Map<string, TagId>();
    for (const { i, tag } of parsed?.tags ?? []) {
      const descriptor = typeof i === 'number' ? batch[i] : undefined;
      if (descriptor && isTagId(tag)) result.set(descriptor.key, tag);
    }
    return result;
  } finally {
    session.destroy();
  }
};

/** One sentence on what a group of steps does together. */
export const summarizeSteps = async (
  base: ModelSession,
  stepTexts: readonly string[],
  signal?: AbortSignal
): Promise<string | undefined> => {
  const session = await base.clone({ signal });
  try {
    const raw = await session.prompt(
      `In one short sentence, say what these steps do together. Answer with {"summary":<sentence>}.\n${stepTexts
        .map((text, index) => `${index}. ${text}`)
        .join('\n')}`,
      { responseConstraint: SUMMARY_SCHEMA, signal }
    );
    const summary = (parseJson(raw) as { summary?: unknown } | undefined)?.summary;
    return typeof summary === 'string' && summary.trim() ? summary.trim().slice(0, 160) : undefined;
  } finally {
    session.destroy();
  }
};

/** Runs tasks one at a time: the model is one device, so two prompts at once only slow both down. */
export const createSerialQueue = (): (<T>(task: () => Promise<T>) => Promise<T>) => {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  };
};
