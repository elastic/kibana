/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { DreamingKbnClient } from './dreaming_events_task';

/** The shipped template for a person's conversations, which is what LongMemEval histories are. */
export const DREAMING_TEMPLATE_ID = 'personal_assistant';
const DREAMING_TEMPLATES_PATH = '/internal/context_engine/dreaming_templates';
const TEMPLATE_HEADERS = {
  'kbn-xsrf': 'context-engine-memory-evals',
  'x-elastic-internal-origin': 'kibana',
  'elastic-api-version': '1',
};
const CONFIG_HASH_LENGTH = 12;

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** What a template sets of a dreaming config: its instructions, facts, entities and relationships. */
export interface DreamingTemplateConfig {
  [key: string]: JsonValue;
}

interface DreamingTemplateResponse {
  id: string;
  summary: string;
  dreaming: DreamingTemplateConfig;
}

/** A template ready to save into an AI index, and a short hash of what it saves. */
export interface ResolvedDreamingTemplate {
  id: string;
  config: DreamingTemplateConfig;
  configHash: string;
}

const stableStringify = (value: JsonValue | undefined): string => {
  if (value === undefined) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
};

export const hashDreamingConfig = (config: DreamingTemplateConfig): string =>
  createHash('sha256').update(stableStringify(config)).digest('hex').slice(0, CONFIG_HASH_LENGTH);

/** The config the setup flow saves: the template's, with its summary opening the instructions. */
export const resolveDreamingTemplate = (
  templates: readonly DreamingTemplateResponse[],
  id: string
): ResolvedDreamingTemplate => {
  const template = templates.find((candidate) => candidate.id === id);
  if (!template) {
    throw new Error(
      `No dreaming template '${id}'. The product offers: ${templates.map((t) => t.id).join(', ')}`
    );
  }
  const { instructions: templateInstructions } = template.dreaming;
  const instructions = [
    template.summary.trim(),
    typeof templateInstructions === 'string' ? templateInstructions.trim() : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  const config: DreamingTemplateConfig = {
    ...template.dreaming,
    ...(instructions ? { instructions } : {}),
  };
  return { id, config, configHash: hashDreamingConfig(config) };
};

/** Reads the template from the running product, so the eval follows what the product ships. */
export const fetchDreamingTemplate = async ({
  kbnClient,
  id = DREAMING_TEMPLATE_ID,
}: {
  kbnClient: DreamingKbnClient;
  id?: string;
}): Promise<ResolvedDreamingTemplate> => {
  const { data } = await kbnClient.request<{ templates: DreamingTemplateResponse[] }>({
    method: 'GET',
    path: DREAMING_TEMPLATES_PATH,
    headers: TEMPLATE_HEADERS,
  });
  return resolveDreamingTemplate(data.templates, id);
};
