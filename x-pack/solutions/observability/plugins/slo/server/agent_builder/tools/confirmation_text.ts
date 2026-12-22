/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { SloToolDeps } from './types';

/**
 * Escapes markdown so that values from the LLM or the stored SLO render as text in the confirmation.
 * Agent Builder builds the confirmation before it validates the tool params, so the value may be missing.
 */
export const escapeMarkdown = (text: string | undefined): string =>
  (text ?? '')
    // The confirmation parser (remark, GFM) drops HTML tags and only unescapes the GFM punctuation.
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/[\\`*_{}[\]()#+\-.!|>~]/g, '\\$&');

/**
 * Names the SLO by its name and id for a confirmation, or by its id alone when the SLO cannot be read.
 */
export const getSloConfirmationLabel = async (
  { getSloClient }: SloToolDeps,
  request: KibanaRequest,
  id: string | undefined
): Promise<string> => {
  const escapedId = escapeMarkdown(id);
  try {
    const sloClient = await getSloClient(request);
    const { name } = await sloClient.getDefinition(id ?? '');
    return `"${escapeMarkdown(name)}" (${escapedId})`;
  } catch {
    return `"${escapedId}"`;
  }
};
