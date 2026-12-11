/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isMap, isScalar, isSeq } from 'yaml';
import { monaco } from '@kbn/code-editor';
import { getBuiltInStepDefinition, STEP_CHILD_CONTAINER_KEYS } from '@kbn/workflows';
import { getSchemaAtPath, getShape } from '@kbn/workflows/common/utils/zod';
import type { z } from '@kbn/zod/v4';
import { getCachedAllConnectorsMap } from '../../../../../../../common/schema';
import type { AutocompleteContext } from '../../context/autocomplete.types';

function resolveStepOutputSchema(stepType: string): z.ZodType | undefined {
  const connector = getCachedAllConnectorsMap()?.get(stepType);
  if (connector?.outputSchema) {
    return connector.outputSchema;
  }
  return getBuiltInStepDefinition(stepType)?.outputSchema;
}

const stepChildContainerKeys = new Set<string>(STEP_CHILD_CONTAINER_KEYS);

/**
 * The YAML path is empty on blank lines, so resolve the cursor's key path and its step from
 * the indentation of the keys above it. The focused step can be a parent of that step, e.g.
 * an `if` whose nested step is followed by another step or an `else`.
 */
function getBlankLineStepPath({
  focusedStepInfo,
  absoluteOffset,
  lineUpToCursor,
  yamlDocument,
  yamlLineCounter,
}: AutocompleteContext): { stepType?: string; path: string[]; node?: unknown } {
  let stepType = focusedStepInfo?.stepType;
  let path: string[] = [];
  const { contents } = yamlDocument;
  // The focused step can be the last step even when the cursor is in a later section, e.g. `triggers`
  const section = isMap(contents)
    ? contents.items.findLast(
        ({ key }) => isScalar(key) && key.range && key.range[0] < absoluteOffset
      )?.key
    : undefined;
  if (!yamlLineCounter || !isScalar(section) || section.value !== focusedStepInfo?.path[0]) {
    return { stepType, path };
  }
  const indent = lineUpToCursor.length;
  let node: unknown = focusedStepInfo?.stepYamlNode;
  while (isMap(node)) {
    const pair = node.items.findLast(
      ({ key }) => isScalar(key) && key.range && key.range[0] < absoluteOffset
    );
    if (!pair || !isScalar(pair.key) || !pair.key.range) {
      break;
    }
    if (indent < yamlLineCounter.linePos(pair.key.range[0]).col) {
      break;
    }
    const key = String(pair.key.value);
    path.push(key);
    node = pair.value;
    if (isSeq(node) && stepChildContainerKeys.has(key)) {
      node = node.items.findLast(
        (item) => isMap(item) && item.range && item.range[0] < absoluteOffset
      );
      const childType = isMap(node) ? node.get('type') : undefined;
      if (typeof childType === 'string') {
        stepType = childType;
        path = [];
      }
    }
  }
  return { stepType, path, node };
}

/**
 * Suggests property names from a step's `outputSchema` when authoring `mock.output` in YAML.
 */
export function getStepMockOutputSuggestions(
  autocompleteContext: AutocompleteContext
): monaco.languages.CompletionItem[] {
  const { focusedStepInfo, range, line } = autocompleteContext;
  if (!focusedStepInfo?.stepType) {
    return [];
  }

  // Only suggest property keys when the cursor is in a key position
  const trimmedLine = line.trim();
  if (trimmedLine.startsWith('output:') || /^[\w][\w-]*\s*:/.test(trimmedLine)) {
    return [];
  }

  let { path: keyPath } = autocompleteContext;
  let stepType: string | undefined = focusedStepInfo.stepType;
  let mappingNode: unknown;
  if (trimmedLine === '') {
    ({ stepType, path: keyPath, node: mappingNode } = getBlankLineStepPath(autocompleteContext));
  } else {
    if (keyPath.at(-1) === trimmedLine) {
      // A key being typed below a sibling is parsed as a null-valued key and ends the path
      keyPath = keyPath.slice(0, -1);
    }
    mappingNode = autocompleteContext.yamlDocument.getIn(keyPath, true);
  }

  // `mock` must be a key of the step itself; blank-line paths are relative to the step
  const mockIndex = trimmedLine === '' ? 0 : focusedStepInfo.path.length;
  if (keyPath[mockIndex] !== 'mock' || keyPath[mockIndex + 1] !== 'output') {
    return [];
  }

  if (!stepType) {
    return [];
  }
  const baseOutputSchema = resolveStepOutputSchema(stepType);
  if (!baseOutputSchema) {
    return [];
  }

  const subSegments = keyPath
    .slice(mockIndex + 2)
    .filter((seg): seg is string => typeof seg === 'string' && seg.length > 0);
  const targetSchema =
    subSegments.length > 0
      ? getSchemaAtPath(baseOutputSchema, subSegments.join('.')).schema
      : baseOutputSchema;
  if (!targetSchema) {
    return [];
  }

  const { absoluteOffset } = autocompleteContext;
  const existingKeys = new Set(
    isMap(mappingNode)
      ? mappingNode.items.flatMap(({ key }) =>
          isScalar(key) &&
          !(key.range && key.range[0] <= absoluteOffset && absoluteOffset <= key.range[1])
            ? [String(key.value)]
            : []
        )
      : []
  );

  const shape = getShape(targetSchema);
  return Object.entries(shape)
    .filter(([propName]) => !existingKeys.has(propName))
    .map(([propName, propSchema]) => ({
      label: propName,
      kind: monaco.languages.CompletionItemKind.Property,
      insertText: `${propName}: `,
      range,
      documentation: propSchema?.description,
    }));
}
