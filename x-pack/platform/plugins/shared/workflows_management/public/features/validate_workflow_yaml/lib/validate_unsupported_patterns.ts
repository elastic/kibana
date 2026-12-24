/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Document, LineCounter, YAMLMap, YAMLSeq } from 'yaml';
import { isCollection, isMap, isScalar, isSeq, visit } from 'yaml';
import { i18n } from '@kbn/i18n';
import type { YamlValidationResult } from '@kbn/workflows-yaml';
import type { UnsupportedJsonSchemaPattern } from '@kbn/zod/v4/from_json_schema';
import { getUnsupportedJsonSchemaPatterns } from '@kbn/zod/v4/from_json_schema';

const WAIT_FOR_INPUT_STEP_TYPE = 'waitForInput';

type FieldSchemaNode = YAMLMap | YAMLSeq;

/** The nodes that declare fields: workflow inputs, trigger inputs and `waitForInput` schemas. */
const collectFieldSchemaNodes = (yamlDocument: Document): FieldSchemaNode[] => {
  const candidates: unknown[] = [yamlDocument.get('inputs', true)];

  const triggers = yamlDocument.get('triggers', true);
  if (isSeq(triggers)) {
    for (const trigger of triggers.items) {
      if (isMap(trigger)) {
        candidates.push(trigger.get('inputs', true));
      }
    }
  }

  const steps = yamlDocument.get('steps', true);
  if (isSeq(steps)) {
    // Steps nest (`foreach`, `if`, `parallel`), so every map under `steps` is checked.
    visit(steps, {
      Map: (_key, step) => {
        if (step.get('type') === WAIT_FOR_INPUT_STEP_TYPE) {
          candidates.push(step.getIn(['with', 'schema'], true));
        }
      },
    });
  }

  return candidates.filter((node): node is FieldSchemaNode => isCollection(node));
};

/** An unresolved or a cyclic alias fails the conversion. Such a schema is not checked. */
const getUnsupportedPatterns = (
  schemaNode: FieldSchemaNode,
  yamlDocument: Document
): UnsupportedJsonSchemaPattern[] => {
  try {
    return getUnsupportedJsonSchemaPatterns(schemaNode.toJS(yamlDocument));
  } catch {
    return [];
  }
};

/**
 * Warns about a field `pattern` that the RE2 regex engine can't compile. A public form matches
 * patterns with RE2 only, so it rejects every value of such a field. The workflow still saves.
 */
export function validateUnsupportedPatterns(
  yamlDocument: Document,
  lineCounter: LineCounter
): YamlValidationResult[] {
  const results: YamlValidationResult[] = [];

  for (const schemaNode of collectFieldSchemaNodes(yamlDocument)) {
    for (const { path, error } of getUnsupportedPatterns(schemaNode, yamlDocument)) {
      const patternNode = schemaNode.getIn([...path, 'pattern'], true);
      if (isScalar(patternNode) && patternNode.range) {
        const [startOffset, endOffset] = patternNode.range;
        const startPos = lineCounter.linePos(startOffset);
        const endPos = lineCounter.linePos(endOffset);

        results.push({
          id: `unsupported-pattern-${startPos.line}-${startPos.col}`,
          owner: 'json-schema-pattern-validation',
          ruleId: 'unsupportedPattern',
          severity: 'warning',
          message: i18n.translate('workflows.validateUnsupportedPatterns.unsupportedPattern', {
            defaultMessage:
              "A public form rejects every value for this field, because the RE2 regex engine can't compile the pattern: {reason}. Rewrite the pattern without lookarounds or backreferences.",
            values: { reason: error },
          }),
          hoverMessage: null,
          startLineNumber: startPos.line,
          startColumn: startPos.col,
          endLineNumber: endPos.line,
          endColumn: endPos.col,
        });
      }
    }
  }

  return results;
}
