/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LineCounter } from 'yaml';
import { fromKueryExpression } from '@kbn/es-query';
import { i18n } from '@kbn/i18n';
import type { WorkflowValidationRuleId } from '@kbn/workflows';
import type { YamlValidationResult } from '@kbn/workflows-yaml';
import {
  getValueFromValueNode,
  type StepPropInfo,
  type WorkflowLookup,
} from '../../../entities/workflows/store/workflow_detail/utils/build_workflow_lookup';

const CONDITION_VALIDATION_OWNER = 'if-condition-validation' as const;
const MAX_CACHED_CONDITIONS = 256;
const conditionSyntaxErrors = new Map<string, string | null>();

const KQL_EXAMPLES_HOVER = [
  '',
  '**KQL condition examples:**',
  '- Equality: `field: value`',
  '- String match: `field: "some text"`',
  '- Dynamic value: `field: "{{foreach.item}}"`',
  '- Numeric comparison: `field > 0` or `field < 100`',
  '- Negation: `NOT field: value`',
  '- Boolean expression: `${{ steps.myStep.output.count > 0 }}`',
].join('\n\n');

function containsTemplate(condition: string): boolean {
  return condition.includes('{{') || condition.includes('${{');
}

function isExpressionSyntax(condition: string): boolean {
  const trimmed = condition.trim();
  return trimmed.startsWith('${{') && trimmed.endsWith('}}');
}

interface OperatorDetectionResult {
  ruleId: WorkflowValidationRuleId;
  message: string;
  hoverMessage: string;
}

/**
 * Detects common invalid operators that KQL doesn't support but users commonly try.
 * KQL treats these as free-text searches rather than throwing errors, so we must
 * detect them explicitly.
 */
function detectInvalidOperator(condition: string): OperatorDetectionResult | null {
  if (/\S+\s*==\s*\S+/.test(condition)) {
    const message = i18n.translate('workflows.validateIfConditions.invalidEqualityOperator', {
      defaultMessage:
        'Invalid condition syntax: "==" is not a valid KQL operator. Use ":" for equality (e.g., "field: value").',
    });
    return {
      ruleId: 'invalidEqualityOperator',
      message,
      hoverMessage: message + KQL_EXAMPLES_HOVER,
    };
  }

  if (/\S+\s*!=\s*\S+/.test(condition)) {
    const message = i18n.translate('workflows.validateIfConditions.invalidInequalityOperator', {
      defaultMessage:
        'Invalid condition syntax: "!=" is not a valid KQL operator. Use "NOT field: value" for inequality.',
    });
    return {
      ruleId: 'invalidInequalityOperator',
      message,
      hoverMessage: message + KQL_EXAMPLES_HOVER,
    };
  }

  if (/\S+\s*(?<![<>!:])=(?!=)\s*\S+/.test(condition) && !condition.includes(':')) {
    const message = i18n.translate('workflows.validateIfConditions.invalidAssignmentOperator', {
      defaultMessage:
        'Invalid condition syntax: "=" is not a valid KQL operator. Use ":" for equality (e.g., "field: value").',
    });
    return {
      ruleId: 'invalidAssignmentOperator',
      message,
      hoverMessage: message + KQL_EXAMPLES_HOVER,
    };
  }

  return null;
}

function makeResult(
  stepId: string,
  propInfo: StepPropInfo,
  lineCounter: LineCounter,
  ruleId: WorkflowValidationRuleId,
  message: string,
  hoverMessage: string
): YamlValidationResult | null {
  const valueRange = propInfo.valueNode?.range;
  if (!valueRange) return null;
  const startPos = lineCounter.linePos(valueRange[0]);
  const endPos = lineCounter.linePos(valueRange[1]);
  return {
    id: `if-condition-${stepId}-${startPos.line}-${startPos.col}`,
    owner: CONDITION_VALIDATION_OWNER,
    ruleId,
    message,
    startLineNumber: startPos.line,
    startColumn: startPos.col,
    endLineNumber: endPos.line,
    endColumn: endPos.col,
    severity: 'error',
    hoverMessage,
  };
}

function validateCondition(
  stepId: string,
  propInfo: StepPropInfo,
  lineCounter: LineCounter
): YamlValidationResult | null {
  const value = getValueFromValueNode(propInfo.valueNode);
  if (typeof value !== 'string' || !value.trim()) return null;

  if (isExpressionSyntax(value)) return null;
  if (containsTemplate(value)) return null;

  const trimmed = value.trim();

  const operatorError = detectInvalidOperator(trimmed);
  if (operatorError) {
    return makeResult(
      stepId,
      propInfo,
      lineCounter,
      operatorError.ruleId,
      operatorError.message,
      operatorError.hoverMessage
    );
  }

  let errorMessage = conditionSyntaxErrors.get(trimmed);
  if (errorMessage === undefined) {
    try {
      fromKueryExpression(trimmed);
      errorMessage = null;
    } catch (error) {
      errorMessage = (error as Error).message;
    }
    if (conditionSyntaxErrors.size >= MAX_CACHED_CONDITIONS) {
      const oldestCondition = conditionSyntaxErrors.keys().next().value;
      if (oldestCondition !== undefined) conditionSyntaxErrors.delete(oldestCondition);
    }
    conditionSyntaxErrors.set(trimmed, errorMessage);
  }

  if (errorMessage === null) return null;

  return makeResult(
    stepId,
    propInfo,
    lineCounter,
    'invalidIfConditionSyntax',
    errorMessage,
    errorMessage + KQL_EXAMPLES_HOVER
  );
}

/**
 * Validates KQL syntax for if-step conditions and step-level `if` conditions.
 * Uses workflowLookup which already exposes propInfos['condition'] and propInfos['if']
 * on every step with the value node and range.
 */
export function validateIfConditions(
  workflowLookup: WorkflowLookup,
  lineCounter: LineCounter
): YamlValidationResult[] {
  const results: YamlValidationResult[] = [];

  for (const step of Object.values(workflowLookup.steps)) {
    const conditionProp = step.stepType === 'if' ? step.propInfos.condition : undefined;
    const ifProp = step.propInfos.if;

    for (const prop of [conditionProp, ifProp]) {
      if (prop) {
        const result = validateCondition(step.stepId, prop, lineCounter);
        if (result) results.push(result);
      }
    }
  }

  return results;
}
