/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import _ from 'lodash';
import { UrlPatternMatcher } from '../autocomplete/components';
import { UrlParams } from '../autocomplete/url_params';
import {
  globalsOnlyAutocompleteComponents,
  compileBodyDescription,
} from '../autocomplete/body_completer';
import type { AutocompleteComponent } from '../autocomplete/components/autocomplete_component';
import { GENERATED_GLOBAL_PREFIX } from '../../../common/constants';

type UrlFactories = ConstructorParameters<typeof UrlPatternMatcher>[0];
type BodyFactories = Parameters<typeof compileBodyDescription>[2];
type UrlParamsDescription = ConstructorParameters<typeof UrlParams>[0];

type EndpointDescription = Record<string, unknown> & {
  id: string;
  patterns: string[];
  methods: string[];
  url_params?: UrlParamsDescription;
  data_autocomplete_rules?: unknown;
  template?: string;
  paramsAutocomplete?: UrlParams;
  bodyAutocompleteRootComponents?: AutocompleteComponent[];
};

interface GlobalRule {
  components?: AutocompleteComponent[];
  description?: unknown;
}

const emptyUrlFactories: UrlFactories = { getComponent: () => undefined };
const emptyBodyFactories: BodyFactories = { getComponent: () => undefined };
const METHOD_ORDER = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'];

/**
 * Standalone API container for Console autocomplete.
 *
 * This intentionally preserves the behavior of the previous JS constructor/prototype pattern.
 */
export class Api {
  public name = '';

  private globalRules: Record<string, GlobalRule | undefined> = Object.create(null);
  private endpoints: Record<string, EndpointDescription> = Object.create(null);
  private methodsByPattern = new Map<string, Set<string>>();

  private urlPatternMatcher: UrlPatternMatcher;
  private globalBodyComponentFactories: BodyFactories;
  private defaultUrlParams: UrlParamsDescription | undefined;

  constructor(
    urlParametrizedComponentFactories: UrlFactories = emptyUrlFactories,
    bodyParametrizedComponentFactories: BodyFactories = emptyBodyFactories,
    defaultUrlParams?: UrlParamsDescription
  ) {
    this.urlPatternMatcher = new UrlPatternMatcher(urlParametrizedComponentFactories);
    this.globalBodyComponentFactories = bodyParametrizedComponentFactories;
    this.defaultUrlParams = defaultUrlParams;
  }

  public addGlobalAutocompleteRules(parentNode: string, rules: unknown) {
    this.globalRules[parentNode] = { description: rules };
  }

  public getGlobalAutocompleteComponents(term: string, throwOnMissing?: boolean) {
    if (term.startsWith(GENERATED_GLOBAL_PREFIX) && throwOnMissing === false) {
      return;
    }
    const rule = this.globalRules[term];
    if (_.isUndefined(rule)) {
      if (throwOnMissing || _.isUndefined(throwOnMissing)) {
        throw new Error("failed to resolve global components for  ['" + term + "']");
      }
      return;
    }
    if (!rule.components) {
      rule.components = compileBodyDescription(
        'GLOBAL.' + term,
        rule.description,
        this.globalBodyComponentFactories
      );
      delete rule.description;
    }
    return rule.components;
  }

  public addEndpointDescription(endpoint: string, description: unknown) {
    const copiedDescription: EndpointDescription = {
      id: endpoint,
      patterns: [endpoint],
      methods: ['GET'],
    };

    if (description && typeof description === 'object') {
      _.assign(copiedDescription, description);
    }

    _.defaults(copiedDescription, {
      id: endpoint,
      patterns: [endpoint],
      methods: ['GET'],
    });

    _.each(copiedDescription.patterns, (p) => {
      this.urlPatternMatcher.addEndpoint(p, copiedDescription);
      let methods = this.methodsByPattern.get(p);
      if (!methods) {
        methods = new Set();
        this.methodsByPattern.set(p, methods);
      }
      copiedDescription.methods.forEach((method) => methods!.add(method));
    });

    copiedDescription.paramsAutocomplete = new UrlParams(
      copiedDescription.url_params,
      this.defaultUrlParams
    );
    let bodyAutocompleteRootComponents: AutocompleteComponent[] | undefined;
    Object.defineProperty(copiedDescription, 'bodyAutocompleteRootComponents', {
      enumerable: true,
      get: () => {
        bodyAutocompleteRootComponents ??= compileBodyDescription(
          copiedDescription.id,
          copiedDescription.data_autocomplete_rules,
          this.globalBodyComponentFactories
        );
        return bodyAutocompleteRootComponents;
      },
    });

    this.endpoints[endpoint] = copiedDescription;
  }

  public getEndpointDescriptionByEndpoint(endpoint: string) {
    return this.endpoints[endpoint];
  }

  public getMethodsForPattern(pattern: string): string[] | undefined {
    const methods = this.methodsByPattern.get(pattern);
    if (!methods || methods.size === 0) {
      return undefined;
    }
    return [...methods].sort((left, right) => {
      const leftIdx = METHOD_ORDER.indexOf(left);
      const rightIdx = METHOD_ORDER.indexOf(right);
      if (leftIdx === -1 && rightIdx === -1) {
        return left.localeCompare(right);
      }
      if (leftIdx === -1) return 1;
      if (rightIdx === -1) return -1;
      return leftIdx - rightIdx;
    });
  }

  public getTopLevelUrlCompleteComponents(method: string) {
    return this.urlPatternMatcher.getTopLevelComponents(method);
  }

  public getUnmatchedEndpointComponents() {
    return globalsOnlyAutocompleteComponents();
  }

  public clear() {
    this.endpoints = {};
    this.globalRules = {};
    this.methodsByPattern.clear();
  }
}
