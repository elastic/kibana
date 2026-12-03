/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { Logger } from '@kbn/logging';
import type { KibanaRequest } from '@kbn/core-http-server';
import type { AuthenticatedUser } from '@kbn/core-security-common';
import type {
  ISavedObjectsAccessRulesExtension,
  ISavedObjectTypeRegistry,
  SavedObject,
  SavedObjectsAccessRuleContext,
  SavedObjectsAccessRuleWriteOperation,
  SavedObjectsAccessRulesReadFilter,
  SavedObjectsTypeAccessRules,
} from '@kbn/core-saved-objects-server';

/**
 * Set while a rule runs. Any saved objects call made from inside a rule (with any client) sees it
 * and skips access rules, so rules never recurse.
 */
const ruleEvaluation = new AsyncLocalStorage<true>();

const isEvaluatingRule = (): boolean => ruleEvaluation.getStore() === true;

const runAsRule = <T>(fn: () => Promise<T>): Promise<T> => ruleEvaluation.run(true, fn);

const allAllowed = (count: number): boolean[] => new Array(count).fill(true);

/** @internal */
export interface AccessRulesExtensionParams {
  typeRegistry: ISavedObjectTypeRegistry;
  request: KibanaRequest;
  getCurrentUser: (request: KibanaRequest) => AuthenticatedUser | null;
  logger: Logger;
}

/**
 * Core implementation of {@link ISavedObjectsAccessRulesExtension}, scoped to a single request.
 *
 * @internal
 */
export class AccessRulesExtension implements ISavedObjectsAccessRulesExtension {
  readonly #typeRegistry: ISavedObjectTypeRegistry;
  readonly #request: KibanaRequest;
  readonly #getCurrentUser: (request: KibanaRequest) => AuthenticatedUser | null;
  readonly #logger: Logger;

  constructor({ typeRegistry, request, getCurrentUser, logger }: AccessRulesExtensionParams) {
    this.#typeRegistry = typeRegistry;
    this.#request = request;
    this.#getCurrentUser = getCurrentUser;
    this.#logger = logger;
  }

  public hasReadRules(type: string): boolean {
    return this.#getRules(type)?.canRead !== undefined;
  }

  public hasWriteRules(type: string): boolean {
    return this.#getRules(type)?.canWrite !== undefined;
  }

  public async getReadFilters({
    types,
    namespace,
  }: {
    types: string[];
    namespace: string | undefined;
  }): Promise<Map<string, SavedObjectsAccessRulesReadFilter>> {
    const filters = new Map<string, SavedObjectsAccessRulesReadFilter>();
    if (isEvaluatingRule()) {
      return filters;
    }
    const context = this.#createContext(namespace);
    for (const type of new Set(types)) {
      const getReadFilter = this.#getRules(type)?.getReadFilter;
      if (!getReadFilter) continue;
      try {
        const filter = await runAsRule(() => getReadFilter(context));
        filters.set(type, filter ? { status: 'restricted', filter } : { status: 'unrestricted' });
      } catch (error) {
        this.#logFailure(type, 'getReadFilter', error);
        filters.set(type, { status: 'denied' });
      }
    }
    return filters;
  }

  public async canRead({
    objects,
    namespace,
  }: {
    objects: SavedObject[];
    namespace: string | undefined;
  }): Promise<boolean[]> {
    return this.#checkObjects(objects, namespace, 'canRead', (rules) => {
      const { canRead } = rules;
      return canRead ? (context, typeObjects) => canRead(context, typeObjects) : undefined;
    });
  }

  public async canWrite({
    operation,
    objects,
    namespace,
  }: {
    operation: SavedObjectsAccessRuleWriteOperation;
    objects: SavedObject[];
    namespace: string | undefined;
  }): Promise<boolean[]> {
    return this.#checkObjects(objects, namespace, 'canWrite', (rules) => {
      const { canWrite } = rules;
      return canWrite
        ? (context, typeObjects) => canWrite(context, operation, typeObjects)
        : undefined;
    });
  }

  /** Groups objects by type, calls each type's rule once, and maps the results back in order. */
  async #checkObjects(
    objects: SavedObject[],
    namespace: string | undefined,
    ruleName: 'canRead' | 'canWrite',
    getCheck: (
      rules: SavedObjectsTypeAccessRules
    ) =>
      | ((context: SavedObjectsAccessRuleContext, objects: SavedObject[]) => Promise<boolean[]>)
      | undefined
  ): Promise<boolean[]> {
    const results = allAllowed(objects.length);
    if (isEvaluatingRule() || objects.length === 0) {
      return results;
    }

    const indicesByType = new Map<string, number[]>();
    objects.forEach(({ type }, index) => {
      indicesByType.set(type, [...(indicesByType.get(type) ?? []), index]);
    });

    const context = this.#createContext(namespace);
    for (const [type, indices] of indicesByType) {
      const rules = this.#getRules(type);
      const check = rules ? getCheck(rules) : undefined;
      if (!check) continue;

      const typeObjects = indices.map((index) => objects[index]);
      const allowed = await this.#runCheck(type, ruleName, () => check(context, typeObjects));
      const valid = Array.isArray(allowed) && allowed.length === typeObjects.length;
      if (allowed !== undefined && !valid) {
        this.#logger.error(
          `Access rule [${ruleName}] for type [${type}] did not return one boolean per object; denying all`
        );
      }
      indices.forEach((objectIndex, position) => {
        results[objectIndex] = valid && allowed[position] === true;
      });
    }
    return results;
  }

  /** Runs a rule check; returns `undefined` (and logs) when the rule throws or rejects. */
  async #runCheck(
    type: string,
    ruleName: string,
    check: () => Promise<boolean[]>
  ): Promise<boolean[] | undefined> {
    try {
      return await runAsRule(check);
    } catch (error) {
      this.#logFailure(type, ruleName, error);
      return undefined;
    }
  }

  #getRules(type: string): SavedObjectsTypeAccessRules | undefined {
    return this.#typeRegistry.getType(type)?.accessRules;
  }

  #createContext(namespace: string | undefined): SavedObjectsAccessRuleContext {
    return {
      request: this.#request,
      user: this.#getCurrentUser(this.#request),
      namespace,
    };
  }

  #logFailure(type: string, ruleName: string, error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    this.#logger.error(`Access rule [${ruleName}] for type [${type}] failed; denying: ${message}`);
  }
}
