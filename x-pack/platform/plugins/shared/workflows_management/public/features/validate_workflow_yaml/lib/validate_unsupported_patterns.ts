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
import {
  getUnsupportedJsonSchemaPatterns,
  MAX_PATTERN_PROGRAM_SIZE,
} from '@kbn/zod/v4/from_json_schema';

const WAIT_FOR_INPUT_STEP_TYPE = 'waitForInput';

type FieldSchemaNode = YAMLMap | YAMLSeq;

/**
 * The nodes that declare the fields of a public form: trigger inputs and `waitForInput` schemas.
 * Workflow `inputs` are not checked: no public form reads them, and a run matches their patterns
 * with JavaScript `RegExp` when RE2 can't compile them.
 */
const collectFieldSchemaNodes = (yamlDocument: Document): FieldSchemaNode[] => {
  const candidates: unknown[] = [];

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

const getMessage = ({ error, programSize }: UnsupportedJsonSchemaPattern): string =>
  programSize === undefined
    ? i18n.translate('workflows.validateUnsupportedPatterns.unsupportedPattern', {
        defaultMessage:
          "A public form rejects every value for this field, because the RE2 regex engine can't compile the pattern: {reason}. Rewrite the pattern without lookarounds or backreferences.",
        values: { reason: error },
      })
    : i18n.translate('workflows.validateUnsupportedPatterns.tooLargePattern', {
        defaultMessage:
          'A public form rejects every value for this field, because the pattern is too large for the RE2 regex engine: the compiled program size {programSize} is over the limit of {limit}. Shorten the pattern or use smaller repeat counts.',
        values: { programSize, limit: MAX_PATTERN_PROGRAM_SIZE },
      });

/**
 * Warns about a field `pattern` that the RE2 regex engine can't compile, or compiles to a program
 * over the size limit. A public form matches patterns with RE2 only, so it rejects every value of
 * such a field. The workflow still saves.
 */
export function validateUnsupportedPatterns(
  yamlDocument: Document,
  lineCounter: LineCounter
): YamlValidationResult[] {
  const results: YamlValidationResult[] = [];

  for (const schemaNode of collectFieldSchemaNodes(yamlDocument)) {
    for (const unsupported of getUnsupportedPatterns(schemaNode, yamlDocument)) {
      const patternNode = schemaNode.getIn([...unsupported.path, 'pattern'], true);
      if (isScalar(patternNode) && patternNode.range) {
        const [startOffset, endOffset] = patternNode.range;
        const startPos = lineCounter.linePos(startOffset);
        const endPos = lineCounter.linePos(endOffset);

        results.push({
          id: `unsupported-pattern-${startPos.line}-${startPos.col}`,
          owner: 'json-schema-pattern-validation',
          ruleId: 'unsupportedPattern',
          severity: 'warning',
          message: getMessage(unsupported),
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
