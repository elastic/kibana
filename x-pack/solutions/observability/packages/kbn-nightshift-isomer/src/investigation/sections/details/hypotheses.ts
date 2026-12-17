/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { md, serializeMarkdown } from '@elastic/isomer-sdk/markdown';
import { clampSlackText } from '@elastic/isomer-sdk/slack';
import { capitalize, oneLine, truncateAtSentence } from '../../../lib';
import type { NotifiableInvestigation } from '../../types';
import { MAX_CANDIDATE_LENGTH } from './constants';

const MAX_RESULT_LENGTH = 300;
const MAX_HYPOTHESES = 3;

const RESULT_SECTION =
  /\*\*Result:?\*\*:?\s*([\s\S]*?)(?=\s+\*\*[Tt]ested:?\*\*:?|\n\s*\*\*[A-Z][a-z]+(?: [a-z]+)*(?::\*\*|\*\*:)|$)/i;
const TESTED_SECTION = /\*\*Tested:?\*\*:?[^\n]*(?:\n|$)/gi;

const hypothesisDetail = (reason: string): string => {
  const marked = RESULT_SECTION.exec(reason)?.[1];
  if (marked !== undefined) {
    const result = truncateAtSentence(marked.trim(), MAX_RESULT_LENGTH);
    return result ? `**Result:** ${result}` : '';
  }
  return truncateAtSentence(reason.replace(TESTED_SECTION, '').trim(), MAX_RESULT_LENGTH);
};

/**
 * Returns the hypotheses as Markdown, or an empty string when there are none to show.
 * Dismissed hypotheses are not findings. Without a confirmed one, the leading open one stands in.
 */
export const hypothesesText = (
  hypotheses: NonNullable<NotifiableInvestigation['hypotheses']>
): string => {
  const byConfidence = [...hypotheses].sort((a, b) => b.confidence - a.confidence);
  const confirmed = byConfidence.filter(({ status }) => status === 'confirmed');
  const shown =
    confirmed.length > 0
      ? confirmed.slice(0, MAX_HYPOTHESES)
      : byConfidence.filter(({ status }) => status === 'investigating').slice(0, 1);
  if (shown.length === 0) {
    return '';
  }
  const items = shown.flatMap(({ candidate, confidence, status, reason }) => {
    const heading = md.paragraph(
      md.strong(clampSlackText(oneLine(candidate), MAX_CANDIDATE_LENGTH)),
      ' ',
      md.emphasis(`(${capitalize(status)} · ${Math.round(confidence * 100)}%)`)
    );
    const detail = hypothesisDetail(reason ?? '');
    return detail ? [heading, md.authored(detail)] : [heading];
  });
  return serializeMarkdown([md.paragraph(md.strong('Hypotheses')), ...items]);
};
