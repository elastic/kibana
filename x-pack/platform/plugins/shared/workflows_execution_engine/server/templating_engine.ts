/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Template } from 'liquidjs';
import { toValue } from 'liquidjs';
import { encodeKqlTemplateValue } from '@kbn/eval-kql';
import { i18n } from '@kbn/i18n';
import type { SafeLiquidEngine } from '@kbn/liquid-engine';
import type { LiquidSettings } from '@kbn/workflows';
import { createWorkflowLiquidEngine } from '@kbn/workflows';
import { yieldToEventLoop } from '@kbn/workflows/server';

type TemplateVariableSegment = string | number;
type TemplateVariableSegments = TemplateVariableSegment[];

interface WorkflowTemplatingEngineOptions {
  liquidSettings?: LiquidSettings;
}

/**
 * Tags that would let a value reach a KQL condition unescaped (`echo`, `cycle`) or encoded twice
 * (`capture` encodes its body, and the captured variable is encoded again when it is output).
 */
const KQL_CONDITION_UNSUPPORTED_TAGS = ['echo', 'cycle', 'capture'];

export class WorkflowTemplatingEngine {
  /**
   * Liquid tags that are not supported in workflow templates.
   */
  private static readonly UNSUPPORTED_TAG_PATTERN = /\{%-?\s*(include|render|layout)\s/i;
  private static readonly TEMPLATE_SYNTAX_PATTERN = /\{\{|\{%/;
  private static readonly PARSED_TEMPLATE_CACHE_SIZE = 64;
  private static readonly VARIABLE_SEGMENTS_CACHE_SIZE = 64;
  private static readonly LIQUID_LIMIT_ERRORS = new Set([
    'memory alloc limit exceeded',
    'parse length limit exceeded',
    'render limit exceeded',
    'template render limit exceeded',
  ]);
  private static readonly LIQUID_LIMIT_ERROR_MESSAGE = i18n.translate(
    'workflowsExecutionEngine.templatingEngine.liquidLimitExceededErrorMessage',
    {
      defaultMessage:
        'Liquid template rendering exceeded a workflow limit. Reduce the template size, simplify loops or filters, reduce the rendered output size, or override the limit in workflow settings and try again.',
    }
  );

  private readonly engine;
  private readonly liquidSettings?: LiquidSettings;
  private kqlConditionEngine?: SafeLiquidEngine;
  private readonly parsedTemplateCache = new Map<string, Template[]>();
  private readonly parsedKqlConditionCache = new Map<string, Template[]>();
  private readonly variableSegmentsCache = new Map<string, TemplateVariableSegments[] | null>();

  constructor(options?: WorkflowTemplatingEngineOptions) {
    const { liquidSettings } = options ?? {};
    this.liquidSettings = liquidSettings;

    this.engine = createWorkflowLiquidEngine({
      strictFilters: true,
      strictVariables: false,
      parseLimit: liquidSettings?.parseLimit,
      renderLimit: liquidSettings?.renderLimit,
      memoryLimit: liquidSettings?.memoryLimit,
    });
  }

  public render<T>(obj: T, context: Record<string, unknown>): T {
    return this.renderValueRecursively(obj, context) as T;
  }

  /**
   * Same as {@link render}, but yields to the event loop before each value at any depth.
   */
  public async renderAsync<T>(obj: T, context: Record<string, unknown>): Promise<T> {
    return (await this.renderValueRecursivelyAsync(obj, context)) as T;
  }

  /**
   * Renders a condition that is going to be parsed as KQL. Every `{{ }}` output is replaced by a
   * token (see `parseKqlTemplate`) so that the value can only ever be a literal in the condition;
   * `{{ value | raw }}` opts out and splices the value in as KQL. `${{ }}` expressions are
   * evaluated as usual.
   */
  public renderCondition<T>(condition: T, context: Record<string, unknown>): T {
    if (typeof condition !== 'string' || this.isExpressionTemplate(condition)) {
      return this.render(condition, context);
    }
    return this.renderString(
      condition,
      context,
      this.getKqlConditionEngine(),
      this.parsedKqlConditionCache
    ) as T;
  }

  public evaluateExpression(template: string, context: Record<string, unknown>): unknown {
    this.validateTemplate(template);

    let resolvedExpression = template.trim();
    const openExpressionIndex = resolvedExpression.indexOf('{{');
    const closeExpressionIndex = resolvedExpression.lastIndexOf('}}');

    if (openExpressionIndex === -1 || closeExpressionIndex === -1) {
      throw new Error(`The provided expression is invalid. Got: ${template}.`);
    }

    resolvedExpression = resolvedExpression
      .substring(openExpressionIndex + 2, closeExpressionIndex)
      .trim();

    try {
      // Liquid literals such as `nil`, `empty` and `blank` evaluate to Drop instances; unwrap them so
      // `${{ value | default: nil }}` yields `null` rather than an opaque object.
      return toValue(this.engine.evalValueSync(resolvedExpression, context));
    } catch (err) {
      throw new Error(`The provided expression is invalid. Got: ${template}.`);
    }
  }

  public extractGlobalVariableSegments(value: unknown): TemplateVariableSegments[] | null {
    const segments: TemplateVariableSegments[] = [];
    const extracted = this.extractGlobalVariableSegmentsRecursively(value, segments);
    return extracted ? segments : null;
  }

  /**
   * Returns the global variable paths of a template string, keeping paths that have dynamic
   * bracket segments rather than discarding the whole template. Returns `null` only when the
   * template cannot be parsed or uses unsupported tags.
   */
  public extractTemplateVariablePaths(
    template: string
  ): ReturnType<SafeLiquidEngine['globalVariableSegmentsSync']> | null {
    const normalizedTemplate = this.normalizeTemplate(template);

    if (!WorkflowTemplatingEngine.TEMPLATE_SYNTAX_PATTERN.test(normalizedTemplate)) {
      return [];
    }

    try {
      this.validateTemplate(normalizedTemplate);
      return this.engine.globalVariableSegmentsSync(this.getParsedTemplate(normalizedTemplate));
    } catch {
      return null;
    }
  }

  private renderValueRecursively(value: unknown, context: Record<string, unknown>): unknown {
    // Handle null and undefined
    if (value === null || value === undefined) {
      return value;
    }

    if (typeof value === 'string' && this.isExpressionTemplate(value)) {
      // remove the first $ only as the evaluateExpression removes the {{ and }} later
      return this.evaluateExpression(value.substring(1), context);
    }

    // Handle string values - render them using the template engine
    if (typeof value === 'string') {
      return this.renderString(value, context);
    }

    // Handle arrays - recursively render each element
    if (Array.isArray(value)) {
      return value.map((item) => this.renderValueRecursively(item, context));
    }

    // Handle objects - recursively render each property
    if (typeof value === 'object') {
      const renderedObject: Record<string, unknown> = {};
      for (const [key, val] of Object.entries(value)) {
        renderedObject[key] = this.renderValueRecursively(val, context);
      }
      return renderedObject;
    }

    // Return primitive values as-is (numbers, booleans, etc.)
    return value;
  }

  private async renderValueRecursivelyAsync(
    value: unknown,
    context: Record<string, unknown>
  ): Promise<unknown> {
    await yieldToEventLoop();

    if (typeof value === 'string') {
      return this.renderValueRecursively(value, context);
    }

    if (Array.isArray(value)) {
      const renderedArray: unknown[] = [];
      for (const item of value) {
        renderedArray.push(await this.renderValueRecursivelyAsync(item, context));
      }
      return renderedArray;
    }

    if (value !== null && typeof value === 'object') {
      const renderedObject: Record<string, unknown> = {};
      for (const [key, val] of Object.entries(value)) {
        renderedObject[key] = await this.renderValueRecursivelyAsync(val, context);
      }
      return renderedObject;
    }

    return value;
  }

  private isExpressionTemplate(value: string): boolean {
    return value.startsWith('${{') && value.endsWith('}}');
  }

  private normalizeTemplate(template: string): string {
    return this.isExpressionTemplate(template) ? template.substring(1) : template;
  }

  private getKqlConditionEngine(): SafeLiquidEngine {
    if (!this.kqlConditionEngine) {
      const { liquidSettings } = this;
      const engine = createWorkflowLiquidEngine({
        strictFilters: true,
        strictVariables: false,
        parseLimit: liquidSettings?.parseLimit,
        renderLimit: liquidSettings?.renderLimit,
        memoryLimit: liquidSettings?.memoryLimit,
        outputEscape: encodeKqlTemplateValue,
      });
      KQL_CONDITION_UNSUPPORTED_TAGS.forEach((tag) => delete engine.tags[tag]);
      this.kqlConditionEngine = engine;
    }
    return this.kqlConditionEngine;
  }

  /**
   * Validates that a template string does not use unsupported Liquid tags.
   */
  private validateTemplate(template: string): void {
    if (WorkflowTemplatingEngine.UNSUPPORTED_TAG_PATTERN.test(template)) {
      throw new Error('Template contains unsupported tags.');
    }
  }

  private renderString(
    template: string,
    context: Record<string, unknown>,
    engine: SafeLiquidEngine = this.engine,
    cache: Map<string, Template[]> = this.parsedTemplateCache
  ): string {
    try {
      this.validateTemplate(template);
      return engine.renderSync(this.getParsedTemplate(template, engine, cache), context);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      // customer-facing error message without the default line number and column number
      const customerFacingErrorMessage = errorMessage.replace(/, line:\d+, col:\d+/g, '');
      throw new Error(
        WorkflowTemplatingEngine.LIQUID_LIMIT_ERRORS.has(customerFacingErrorMessage)
          ? WorkflowTemplatingEngine.LIQUID_LIMIT_ERROR_MESSAGE
          : customerFacingErrorMessage
      );
    }
  }

  private extractGlobalVariableSegmentsRecursively(
    value: unknown,
    segments: TemplateVariableSegments[]
  ): boolean {
    if (value === null || value === undefined) {
      return true;
    }

    if (typeof value === 'string') {
      const extractedSegments = this.extractTemplateVariableSegments(value);
      if (extractedSegments === null) {
        return false;
      }
      segments.push(...extractedSegments);
      return true;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        if (!this.extractGlobalVariableSegmentsRecursively(item, segments)) {
          return false;
        }
      }
      return true;
    }

    if (typeof value === 'object') {
      for (const nestedValue of Object.values(value)) {
        if (!this.extractGlobalVariableSegmentsRecursively(nestedValue, segments)) {
          return false;
        }
      }
    }

    return true;
  }

  private extractTemplateVariableSegments(template: string): TemplateVariableSegments[] | null {
    const normalizedTemplate = this.normalizeTemplate(template);

    if (!WorkflowTemplatingEngine.TEMPLATE_SYNTAX_PATTERN.test(normalizedTemplate)) {
      return [];
    }

    const cached = this.variableSegmentsCache.get(normalizedTemplate);
    if (cached !== undefined) {
      this.variableSegmentsCache.delete(normalizedTemplate);
      this.variableSegmentsCache.set(normalizedTemplate, cached);
      return cached;
    }

    const allSegments = this.extractTemplateVariablePaths(normalizedTemplate);
    if (allSegments === null) {
      this.setVariableSegmentsCache(normalizedTemplate, null);
      return null;
    }

    const extractedSegments = allSegments.filter((path): path is TemplateVariableSegments =>
      path.every(
        (segment): segment is TemplateVariableSegment =>
          typeof segment === 'string' || typeof segment === 'number'
      )
    );

    const result = extractedSegments.length === allSegments.length ? extractedSegments : null;

    this.setVariableSegmentsCache(normalizedTemplate, result);
    return result;
  }

  private getParsedTemplate(
    template: string,
    engine: SafeLiquidEngine = this.engine,
    cache: Map<string, Template[]> = this.parsedTemplateCache
  ): Template[] {
    const cached = cache.get(template);
    if (cached) {
      cache.delete(template);
      cache.set(template, cached);
      return cached;
    }

    const parsedTemplate = engine.parse(template);
    cache.set(template, parsedTemplate);
    if (cache.size > WorkflowTemplatingEngine.PARSED_TEMPLATE_CACHE_SIZE) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) {
        cache.delete(oldestKey);
      }
    }

    return parsedTemplate;
  }

  private setVariableSegmentsCache(
    template: string,
    segments: TemplateVariableSegments[] | null
  ): void {
    this.variableSegmentsCache.set(template, segments);
    if (this.variableSegmentsCache.size > WorkflowTemplatingEngine.VARIABLE_SEGMENTS_CACHE_SIZE) {
      const oldestKey = this.variableSegmentsCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.variableSegmentsCache.delete(oldestKey);
      }
    }
  }
}
