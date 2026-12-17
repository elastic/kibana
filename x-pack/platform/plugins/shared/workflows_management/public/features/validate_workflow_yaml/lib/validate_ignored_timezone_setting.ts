/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Document, LineCounter } from 'yaml';
import { isMap, isPair, isScalar, isSeq } from 'yaml';
import { DEPRECATED_SETTINGS_TIMEZONE_MESSAGE } from '@kbn/workflows';
import type { YamlValidationResult } from '@kbn/workflows-yaml';

export function validateIgnoredTimezoneSetting(
  yamlDocument: Document,
  lineCounter: LineCounter
): YamlValidationResult[] {
  const settings = yamlDocument.get('settings', true);
  if (!isMap(settings)) {
    return [];
  }

  const triggers = yamlDocument.get('triggers', true);
  if (isSeq(triggers) && triggers.items.some((trigger) => isMap(trigger) && trigger.has('quota'))) {
    return [];
  }

  const timezonePair = settings.items.find(
    (item) => isPair(item) && isScalar(item.key) && item.key.value === 'timezone'
  );
  if (!timezonePair || !isPair(timezonePair) || !isScalar(timezonePair.key)) {
    return [];
  }

  const { range } = timezonePair.key;
  if (!range) {
    return [];
  }

  const [startOffset, endOffset] = range;
  const startPos = lineCounter.linePos(startOffset);
  const endPos = lineCounter.linePos(endOffset);

  return [
    {
      id: `ignored-timezone-setting-${startPos.line}-${startPos.col}`,
      owner: 'deprecated-step-validation',
      ruleId: 'ignoredTimezoneSetting',
      severity: 'warning',
      message: DEPRECATED_SETTINGS_TIMEZONE_MESSAGE,
      hoverMessage: null,
      startLineNumber: startPos.line,
      startColumn: startPos.col,
      endLineNumber: endPos.line,
      endColumn: endPos.col,
    },
  ];
}
