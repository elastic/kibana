/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TinesStoryExport } from '../../../../../../../../../../common/siem_migrations/model/vendor/workflows/tines.gen';
import type { OriginalWorkflow } from '../../../../../../../../../../common/siem_migrations/model/workflow_migration.gen';
import type { NodeHelperCreator } from '../../../../../../../common/task/agent/helpers/types';
import type { TranslationContext } from '../../../../types';
import {
  PAGES_INSTRUCTIONS,
  SEND_TO_STORY_CALLEE_INSTRUCTIONS,
  TINES_BATCH_RULES,
  TINES_REFERENCES,
} from './prompts';

type TinesAgent = TinesStoryExport['agents'][number];

/** Layout-only keys, dropped. */
const DROPPED_KEYS = new Set(['diagram_layout', 'diagram_notes']);

/**
 * Actions the parity doc marks out of scope for 9.7. Type aliases come from the skill's
 * tines-json-schema.md "Type Aliases" table.
 */
const UNSUPPORTED_ACTIONS: Array<{
  label: string;
  reason: string;
  matches: (agent: TinesAgent) => boolean;
}> = [
  {
    label: 'Receive Email',
    reason: 'workflows have no email trigger',
    matches: ({ type }) => /^(agents::imapagent|imap|receiveemail)$/i.test(type),
  },
  {
    label: 'Run Script',
    reason: 'workflows have no code execution',
    matches: ({ type }) => /^(agents::runscriptagent|runscript)$/i.test(type),
  },
  {
    label: 'Event Transform: automatic',
    reason: 'workflows have no script step',
    matches: ({ type, options }) =>
      /^(agents::eventtransformationagent|eventtransformation|event_transform)$/i.test(type) &&
      String((options as { mode?: unknown } | undefined)?.mode).toLowerCase() === 'automatic',
  },
];

export type GetPrepareTranslationParams = Record<string, never>;
export interface PrepareTranslationInput {
  original_workflow: OriginalWorkflow;
}
export interface PrepareTranslationOutput {
  /** The export without embedded sub-stories or layout, for every prompt (generator and fidelity). */
  prompt_story: string;
  unsupported_reasons: string[];
  /** Absent when the original workflow has an unsupported action: the graph goes straight to translationResult. */
  translation_context?: TranslationContext;
}

/** The original workflow as every prompt sees it: omit embedded sub-stories and diagram layout. */
const getPromptStory = (story: TinesStoryExport): string => {
  const { send_to_stories: _embedded, ...ownStory } = story as TinesStoryExport & {
    send_to_stories?: unknown;
  };
  return JSON.stringify(ownStory, (key, value) =>
    DROPPED_KEYS.has(key.toLowerCase()) ? undefined : value
  );
};

/** A form or page with at least one field: most exports carry an empty default `form`. */
const hasPageFields = (story: TinesStoryExport): boolean => {
  const raw = story as {
    form?: { fields?: unknown[] };
    forms?: Array<{ fields?: unknown[] }>;
    pages?: Array<{ fields?: unknown[] }>;
  };
  return [raw.form, ...(raw.forms ?? []), ...(raw.pages ?? [])].some(
    (page) => (page?.fields?.length ?? 0) > 0
  );
};

/** Parity-doc unsupported actions; checked before any LLM call. Disabled actions never run, so they're skipped. */
export const getUnsupportedActionReasons = (story: TinesStoryExport): string[] =>
  story.agents.flatMap((agent) => {
    if (agent.disabled) return [];
    const match = UNSUPPORTED_ACTIONS.find(({ matches }) => matches(agent));
    return match
      ? [`Action "${agent.name}" (${match.label}) is not supported: ${match.reason}.`]
      : [];
  });

export const getPrepareTranslation: NodeHelperCreator<
  GetPrepareTranslationParams,
  PrepareTranslationInput,
  PrepareTranslationOutput
> = () => {
  return async ({ original_workflow: original }) => {
    const story = TinesStoryExport.parse(JSON.parse(original.data));
    const promptStory = getPromptStory(story);
    const unsupportedReasons = getUnsupportedActionReasons(story);
    if (unsupportedReasons.length > 0) {
      return {
        prompt_story: promptStory,
        unsupported_reasons: unsupportedReasons,
      };
    }
    const isCallee =
      (story as { send_to_story_enabled?: unknown }).send_to_story_enabled === true;
    return {
      prompt_story: promptStory,
      unsupported_reasons: unsupportedReasons,
      translation_context: {
        nl_query: `Create an Elastic workflow named "${story.name}" that does what the Tines story in the context does.`,
        additional_context: `## Tines story export\n\`\`\`json\n${promptStory}\n\`\`\``,
        additional_instructions: [
          TINES_BATCH_RULES,
          ...(isCallee ? [SEND_TO_STORY_CALLEE_INSTRUCTIONS] : []),
          ...(hasPageFields(story) ? [PAGES_INSTRUCTIONS] : []),
          TINES_REFERENCES,
        ].join('\n\n'),
      },
    };
  };
};
