/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { md, serializeMarkdown } from '@elastic/isomer-sdk/markdown';
import { clampSlackText } from '@elastic/isomer-sdk/slack';
import { capitalize, oneLine } from '../../../lib';
import type { NotifiableInvestigation } from '../../types';
import { MAX_CANDIDATE_LENGTH } from './constants';

/** Returns the proposed actions as Markdown, or an empty string when there are none. */
export const proposalsText = (
  recommendations: NonNullable<NotifiableInvestigation['recommendations']>
): string => {
  if (recommendations.length === 0) {
    return '';
  }
  const items = recommendations.map(({ title, impact, confidence }) => {
    const levels = [
      impact && `${capitalize(impact)} impact`,
      confidence && `${capitalize(confidence)} confidence`,
    ].filter(Boolean);
    return md.paragraph(
      md.strong(clampSlackText(oneLine(title), MAX_CANDIDATE_LENGTH)),
      ...(levels.length > 0 ? [' ', md.emphasis(`(${levels.join(' · ')})`)] : [])
    );
  });
  return serializeMarkdown([
    md.paragraph(md.strong('Proposed actions')),
    md.list(items, { ordered: true }),
  ]);
};
