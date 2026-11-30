/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Liquid } from 'liquidjs';
import {
  CUSTOM_CONTENT_MAX_HEIGHT,
  CUSTOM_CONTENT_MAX_TEMPLATE_BYTES,
  CUSTOM_CONTENT_MIN_HEIGHT,
  CUSTOM_CONTENT_SCRIPT_PATTERN,
} from '@kbn/custom-content-common';
import { describeMissingPanel, getQueries } from '../custom_content_output';
import type { CustomContentEvaluator } from '../types';

const LIQUID_TAG = /\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/;

export const CUSTOM_CONTENT_TEMPLATE_EVALUATOR_NAME = 'Custom Content Template';

/** The stored template is usable: present, script-free, within the size and height limits. */
const liquid = new Liquid();

export const isValidLiquid = (template: string): boolean => {
  try {
    liquid.parse(template.trim());
    return true;
  } catch {
    return false;
  }
};

export const createTemplateValidityEvaluator = (): CustomContentEvaluator => ({
  name: CUSTOM_CONTENT_TEMPLATE_EVALUATOR_NAME,
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output }) => {
    const panel = output.after;
    if (!panel) {
      return {
        score: 0,
        label: 'no-panel',
        explanation: describeMissingPanel(output),
      };
    }

    const { template, height } = panel;
    const checks: Array<{ name: string; passed: boolean }> = [
      {
        name: 'has a template',
        passed: typeof template === 'string' && template.trim().length > 0,
      },
      {
        name: 'is valid Liquid',
        passed: isValidLiquid(template ?? ''),
      },
      {
        name: 'has no script tag',
        passed: !CUSTOM_CONTENT_SCRIPT_PATTERN.test(template ?? ''),
      },
      {
        // A panel without a query is shown as plain HTML, so a Liquid tag would appear as raw text.
        name: 'has no Liquid tags on a panel without a query',
        passed: getQueries(panel).length > 0 || !LIQUID_TAG.test(template ?? ''),
      },
      {
        name: 'is within the size limit',
        passed: Buffer.byteLength(template ?? '', 'utf8') <= CUSTOM_CONTENT_MAX_TEMPLATE_BYTES,
      },
      {
        name: 'declares a height within bounds',
        passed:
          height === undefined ||
          (height >= CUSTOM_CONTENT_MIN_HEIGHT && height <= CUSTOM_CONTENT_MAX_HEIGHT),
      },
    ];
    const failed = checks.filter(({ passed }) => !passed).map(({ name }) => name);
    const score = (checks.length - failed.length) / checks.length;

    return {
      score,
      label: failed.length === 0 ? 'valid' : 'invalid',
      explanation:
        failed.length === 0
          ? 'The template passed every check.'
          : `Template failed: ${failed.join(', ')}.`,
      metadata: { height },
    };
  },
});
