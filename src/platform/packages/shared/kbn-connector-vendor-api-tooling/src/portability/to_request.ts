/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { escapeRegExp, get } from 'lodash';
import type { InputLookup } from './merge_runs';
import { markOptional, mergeBooleans, overlay } from './merge_runs';
import { fail } from './not_portable';
import type { NormalizedCall } from './normalize_call';
import { normalizeCall } from './normalize_call';
import type { HandlerRun } from './run_handler';
import type { TemplateContext } from './templatize';
import { leftoverPlaceholder, lookupToken, templatize } from './templatize';

/** What the URL of a request is made of, which the connector's config decides. */
export interface UrlConfig {
  /** Config fields holding a URL. */
  readonly urlFields: readonly string[];
  /** The URL field the last request started from. */
  currentBaseField?: string;
  /** The origin of a host built from config fields, such as `https://{{ config.subdomain }}.zendesk.com`. */
  originTemplate?: string;
  /** The origin that depends on a config field with a default, such as a region. */
  derivedOrigin?: string;
}

export interface DeclarativeRequest {
  method: string;
  url: string;
  query?: Record<string, unknown>;
  headers?: Record<string, unknown>;
  body?: unknown;
  bodyType?: 'form' | 'text';
  response?: { dataPath?: string; outputKey?: string };
}

export interface DroppedInput {
  readonly input: string;
  readonly config: string;
}

export interface RequestRuns {
  readonly full: HandlerRun;
  readonly minimal: HandlerRun;
  /** What the required-only run got as input; `undefined` for a handler without one. */
  readonly minimalInput: unknown;
  readonly flipped: ReadonlyArray<{ readonly booleanPath: string; readonly run: HandlerRun }>;
}

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

const urlTemplate = (url: string, context: TemplateContext, config: UrlConfig): string => {
  const templated = String(templatize(url, context, 'url'));
  if (templated.includes('?')) {
    fail('it puts an optional input in the URL', 'request_variant');
  }
  // A URL config field the URL starts with is the base URL.
  const fromField = /^\{\{ config\.([A-Za-z0-9_]+) \}\}(.*)$/.exec(templated);
  if (fromField && config.urlFields.includes(fromField[1])) {
    if (fromField[2] !== '' && !/^[/?#]/.test(fromField[2])) {
      fail('its URL continues its base URL without a path separator', 'multiple_urls');
    }
    config.currentBaseField = fromField[1];
    return `{{ config.baseUrl }}${fromField[2]}`;
  }
  // A host that depends on a config field with a default, such as a region, found by changing it.
  if (config.derivedOrigin && templated.startsWith(config.derivedOrigin)) {
    return `{{ config.baseUrl }}${templated.slice(config.derivedOrigin.length)}`;
  }
  const origin = /^https?:\/\/[^/]*/.exec(templated)?.[0] ?? '';
  if (origin.includes('{{ input.')) {
    fail('its URL host comes from an input', 'multiple_urls');
  }
  if (origin.includes('{{')) {
    // A host built from config fields, such as https://{{ config.subdomain }}.zendesk.com, becomes
    // the base URL, which is the only config a declarative request takes its origin from.
    if (config.originTemplate !== undefined && config.originTemplate !== origin) {
      fail(
        `its URL host is built from config differently from other actions' (${origin})`,
        'multiple_urls'
      );
    }
    config.originTemplate = origin;
    return `{{ config.baseUrl }}${templated.slice(origin.length)}`;
  }
  return templated;
};

/**
 * An optional input that overrides a config field (`input.projectId ?? config.projectId`) has no
 * declarative form; the URL takes the config field, and the input is left out.
 */
const findDroppedInputs = (url: string, minimalUrl: string): DroppedInput[] => {
  const pieces = url.split(/(\{\{ input\.[A-Za-z0-9_.]+ \}\})/);
  const isInput = (piece: string): boolean => /^\{\{ input\./.test(piece);
  const regex = new RegExp(
    `^${pieces
      .map((piece) =>
        isInput(piece)
          ? `(\\{\\{ config\\.[A-Za-z0-9_]+ \\}\\}|${escapeRegExp(piece)})`
          : escapeRegExp(piece)
      )
      .join('')}$`
  );
  const match = regex.exec(minimalUrl);
  const inputs = pieces.filter(isInput);
  if (!match) {
    return fail('its URL depends on which inputs are set', 'request_variant');
  }
  const dropped: DroppedInput[] = [];
  match.slice(1).forEach((value, index) => {
    if (value !== inputs[index]) {
      dropped.push({ input: inputs[index].slice(3, -3), config: value.slice(3, -3) });
    }
  });
  return dropped;
};

/**
 * Finds what an input of the required-only run holds, templated like the request it is compared
 * with. Config, and the parts of an array or a free-form object, are the same in every run.
 */
const inputLookup =
  (input: unknown, context: TemplateContext, where: string): InputLookup =>
  (templatePath) => {
    const [root, ...segments] = templatePath.split('.');
    if (root !== 'input' || /\[\]|\{\}/.test(templatePath)) {
      return `{{ ${templatePath} }}`;
    }
    return templatize(get(input, segments), context, where);
  };

/**
 * The context of the required-only run, without the inputs it left out: a handler's fallback that
 * equals one of their sampled values, such as the first of an enum, is a value of its own.
 */
const withoutOmitted = (context: TemplateContext, input: unknown): TemplateContext => {
  const isGiven = (templatePath: string): boolean => {
    const [root, ...segments] = templatePath.replace(/(\[\]|\{\}).*$/, '').split('.');
    return root !== 'input' || segments.length === 0 || get(input, segments) !== undefined;
  };
  return {
    placeholders: context.placeholders.only(isGiven),
    objects: context.objects.filter(({ templatePath }) => isGiven(templatePath)),
  };
};

/**
 * The declarative request for an action, from its runs, the inputs the URL takes from config, and the
 * fallbacks the handler has for inputs that are left out.
 */
export const toRequest = (
  runs: RequestRuns,
  context: TemplateContext,
  config: UrlConfig
): { request: DeclarativeRequest; dropped: DroppedInput[]; handlerDefaults: string[] } => {
  const handlerDefaults: string[] = [];
  const givenContext = withoutOmitted(context, runs.minimalInput);
  const full = normalizeCall(runs.full.call);
  const minimal = normalizeCall(runs.minimal.call);
  const flipped = runs.flipped.map(({ booleanPath, run }) => ({
    booleanPath,
    call: normalizeCall(run.call),
  }));
  if (
    [minimal, ...flipped.map(({ call }) => call)].some(({ method }) => method !== full.method) ||
    !METHODS.includes(full.method)
  ) {
    fail(`it sends ${full.method}, or a method that depends on the inputs`, 'request_variant');
  }
  const formContext = (name: 'query' | 'headers' | 'body', call: NormalizedCall): string =>
    name === 'body' && call.bodyType === 'form' ? 'form' : name;
  const part = (name: 'query' | 'headers' | 'body'): unknown => {
    let templated = templatize(full[name], context, formContext(name, full));
    for (const { booleanPath, call } of flipped) {
      templated = overlay(
        templated,
        mergeBooleans(
          templatize(full[name], context, formContext(name, full)),
          templatize(call[name], context, formContext(name, call)),
          booleanPath,
          name
        )
      );
    }
    const where = formContext(name, minimal);
    return markOptional(
      templated,
      templatize(minimal[name], givenContext, where),
      name,
      inputLookup(runs.minimalInput, givenContext, where),
      handlerDefaults
    );
  };
  let url = urlTemplate(full.url, context, config);
  const minimalUrl = urlTemplate(minimal.url, givenContext, config);
  let dropped: DroppedInput[] = [];
  if (minimalUrl !== url) {
    dropped = findDroppedInputs(url, minimalUrl);
    url = minimalUrl;
  }
  if (
    flipped.some(
      ({ call }) =>
        urlTemplate(call.url, context, config) !== urlTemplate(full.url, context, config)
    )
  ) {
    fail('its URL depends on which inputs are set', 'request_variant');
  }
  const request: DeclarativeRequest = { method: full.method, url };
  const query = part('query') as Record<string, unknown>;
  if (Object.keys(query).length > 0) {
    request.query = query;
  }
  const headers = part('headers') as Record<string, unknown>;
  if (Object.keys(headers).length > 0) {
    request.headers = headers;
  }
  if (full.body !== undefined) {
    if (full.bodyType !== minimal.bodyType) {
      fail('its body type depends on the inputs', 'request_variant');
    }
    request.body = part('body');
    if (full.bodyType) {
      request.bodyType = full.bodyType;
    }
  } else if (minimal.body !== undefined || flipped.some(({ call }) => call.body !== undefined)) {
    fail('it sends a body only for some inputs', 'request_variant');
  }
  const leftover = leftoverPlaceholder(request, context.placeholders);
  if (leftover) {
    fail(
      `it changes an input before sending it (${lookupToken(context.placeholders, leftover) ?? leftover})`,
      'template_filter'
    );
  }
  // Inputs the request doesn't send are ones the handler only used to decide something.
  return { request, dropped, handlerDefaults };
};
