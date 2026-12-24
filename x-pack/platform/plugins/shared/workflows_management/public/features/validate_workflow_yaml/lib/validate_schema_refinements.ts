/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Document, LineCounter, Range, YAMLMap, YAMLSeq } from 'yaml';
import { isCollection, isMap, isScalar } from 'yaml';
import type { YamlValidationResult } from '@kbn/workflows-yaml';
import { InvalidYamlSchemaError } from '@kbn/workflows-yaml';
import type { z } from '@kbn/zod/v4';
import { parseWorkflowYaml } from '../../../../common/lib/parse_workflow_yaml';

type IssuePath = ReadonlyArray<PropertyKey>;

// Marks a mapping value by its key, and a map in a list (like a step) or at the root by its
// first entry.
const getCollectionRange = (node: YAMLMap | YAMLSeq, parent: unknown): Range | null | undefined => {
  const key = isMap(parent) ? parent.items.find(({ value }) => value === node)?.key : undefined;
  if (isScalar(key)) {
    return key.range;
  }
  const firstPair = isMap(node) ? node.items[0] : undefined;
  if (isScalar(firstPair?.key) && firstPair.key.range) {
    const valueRange = isScalar(firstPair.value) ? firstPair.value.range : undefined;
    const [, end, nodeEnd] = valueRange ?? firstPair.key.range;
    return [firstPair.key.range[0], end, nodeEnd];
  }
  return node.range;
};

// A refine on a missing key reports that key's path, so the deepest existing node on the path
// is used.
const getIssueRange = (yamlDocument: Document, path: IssuePath): Range | null | undefined => {
  for (let depth = path.length; depth >= 0; depth--) {
    const node = yamlDocument.getIn(path.slice(0, depth), true);
    if (isScalar(node)) {
      return node.range;
    }
    if (isCollection(node)) {
      const parent = depth > 0 ? yamlDocument.getIn(path.slice(0, depth - 1), true) : undefined;
      return getCollectionRange(node, parent);
    }
  }
  return undefined;
};

/**
 * Shows the workflow schema's refinements (`.refine()`, `superRefine`) in the editor. JSON
 * Schema can't express them, so Monaco misses them while the server rejects the workflow.
 * Uses the server's parse and keeps its refinement issues, with the same message and rule.
 */
export const validateSchemaRefinements = (
  yamlString: string,
  lineCounter: LineCounter,
  workflowZodSchema: z.ZodType
): YamlValidationResult[] => {
  let parseResult: ReturnType<typeof parseWorkflowYaml>;
  try {
    parseResult = parseWorkflowYaml(yamlString, workflowZodSchema);
  } catch {
    // Zod doesn't catch a throwing plugin refine, and letting it through clears every validator's markers.
    return [];
  }
  if (parseResult.success || !(parseResult.error instanceof InvalidYamlSchemaError)) {
    return [];
  }

  const { document } = parseResult;
  return (parseResult.error.formattedZodError?.issues ?? []).flatMap(
    (issue, index): YamlValidationResult[] => {
      const range = issue.code === 'custom' ? getIssueRange(document, issue.path) : undefined;
      if (!range) {
        return [];
      }
      const startPos = lineCounter.linePos(range[0]);
      const endPos = lineCounter.linePos(range[1]);
      return [
        {
          id: `schema-refinement-${index}-${startPos.line}-${startPos.col}`,
          owner: 'schema-refinement-validation',
          ruleId: 'schemaViolation',
          severity: 'error',
          message: issue.message,
          hoverMessage: null,
          startLineNumber: startPos.line,
          startColumn: startPos.col,
          endLineNumber: endPos.line,
          endColumn: endPos.col,
        },
      ];
    }
  );
};
