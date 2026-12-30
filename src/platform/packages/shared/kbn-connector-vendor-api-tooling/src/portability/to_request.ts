/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { escapeRegExp, get } from 'lodash';
import { isRecord } from '../emulator/schema/schema_walk';
import type { EnumRuns, InputLookup } from './merge_runs';
import { markOptional, mergeBooleans, mergeEnum, overlay } from './merge_runs';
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

/** A run with the values it was given, which tell a whole object it sends. */
export interface EnumRun {
  readonly run: HandlerRun;
  readonly context: TemplateContext;
}

export interface RequestRuns {
  readonly full: HandlerRun;
  readonly minimal: HandlerRun;
  /** What the required-only run got as input; `undefined` for a handler without one. */
  readonly minimalInput: unknown;
  readonly flipped: ReadonlyArray<{ readonly booleanPath: string; readonly run: HandlerRun }>;
  /** For each enum, the full run with each of its other values. */
  readonly enums: ReadonlyArray<EnumRuns<EnumRun>>;
}

/** Whether a value holds what a handler makes of a text placeholder it turns into a number. */
const holdsNaN = (value: unknown): boolean =>
  Number.isNaN(value) ||
  value === 'NaN' ||
  ((Array.isArray(value) || isRecord(value)) && Object.values(value).some(holdsNaN));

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

interface MinimalUrl {
  /** The URL, with the inputs that override a config field replaced by that field. */
  readonly url: string;
  readonly dropped: DroppedInput[];
}

/**
 * Compares the URL with the one of the required-only run. An optional input that overrides a config
 * field (`input.projectId ?? config.projectId`) has no declarative form; the URL takes the config
 * field, and the input is left out. An enum's value has no placeholder, so it is in `minimalUrl` as
 * is: the one the run got, or the handler's own fallback for it, which is added to `handlerDefaults`.
 */
const mergeMinimalUrl = (
  url: string,
  minimalUrl: string,
  enumPaths: ReadonlySet<string>,
  inputOf: InputLookup,
  handlerDefaults: string[]
): MinimalUrl => {
  if (url === minimalUrl) {
    return { url, dropped: [] };
  }
  const pieces = url.split(/(\{\{ input\.[A-Za-z0-9_.]+ \}\})/);
  const isInput = (piece: string): boolean => piece.startsWith('{{ input.');
  const pathOf = (piece: string): string => piece.slice(3, -3);
  const regex = new RegExp(
    `^${pieces
      .map((piece) => {
        if (!isInput(piece)) {
          return escapeRegExp(piece);
        }
        const literal = enumPaths.has(pathOf(piece)) ? '|[^/?#{}]+' : '';
        return `(\\{\\{ config\\.[A-Za-z0-9_]+ \\}\\}|${escapeRegExp(piece)}${literal})`;
      })
      .join('')}$`
  );
  const match = regex.exec(minimalUrl);
  if (!match) {
    return fail('its URL depends on which inputs are set', 'request_variant');
  }
  const sent = match.slice(1);
  const dropped: DroppedInput[] = [];
  const merged = pieces.map((piece) => {
    if (!isInput(piece)) {
      return piece;
    }
    const value = sent.shift();
    if (value === undefined || value === piece) {
      return piece;
    }
    const input = pathOf(piece);
    if (value.startsWith('{{')) {
      dropped.push({ input, config: pathOf(value) });
      return value;
    }
    const given = inputOf(input);
    if (given === undefined) {
      handlerDefaults.push(`${input} falls back to ${JSON.stringify(decodeURIComponent(value))}`);
    } else if (![String(given), encodeURIComponent(String(given))].includes(value)) {
      fail('its URL depends on which inputs are set', 'request_variant');
    }
    return piece;
  });
  return { url: merged.join(''), dropped };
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
 * equals one of their sampled values is a value of its own.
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
  const enums = runs.enums.map(({ others, ...rest }) => ({
    ...rest,
    others: others.map(({ value, sent }) => ({
      value,
      sent: { call: normalizeCall(sent.run.call), context: sent.context },
    })),
  }));
  const enumCalls = enums.flatMap(({ others }) => others.map(({ sent }) => sent.call));
  if (
    [minimal, ...flipped.map(({ call }) => call), ...enumCalls].some(
      ({ method }) => method !== full.method
    ) ||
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
    for (const { others, ...rest } of enums) {
      templated = mergeEnum(
        templated,
        templatize(full[name], context, formContext(name, full)),
        {
          ...rest,
          others: others.map(({ value, sent }) => ({
            value,
            sent: templatize(sent.call[name], sent.context, formContext(name, sent.call)),
          })),
        },
        formContext(name, full),
        new Map(enums.map(({ templatePath, value }) => [templatePath, String(value)]))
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
  const fullUrl = urlTemplate(full.url, context, config);
  let templatedUrl: unknown = fullUrl;
  for (const { others, templatePath, value } of enums) {
    const urls = others.map((other) => ({
      value: encodeURIComponent(String(other.value)),
      sent: urlTemplate(other.sent.call.url, context, config),
    }));
    try {
      templatedUrl = mergeEnum(
        templatedUrl,
        fullUrl,
        { templatePath, value: encodeURIComponent(String(value)), others: urls },
        'url',
        new Map(enums.map((entry) => [entry.templatePath, encodeURIComponent(String(entry.value))]))
      );
    } catch {
      fail(`its URL depends on ${templatePath}, other than by its value`, 'request_variant');
    }
  }
  if (/^https?:\/\/[^/]*\{\{ input\./.test(String(templatedUrl))) {
    fail('its URL host comes from an input', 'multiple_urls');
  }
  const { url, dropped } = mergeMinimalUrl(
    String(templatedUrl),
    urlTemplate(minimal.url, givenContext, config),
    new Set(enums.map(({ templatePath }) => templatePath)),
    inputLookup(runs.minimalInput, givenContext, 'url'),
    handlerDefaults
  );
  if (flipped.some(({ call }) => urlTemplate(call.url, context, config) !== fullUrl)) {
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
  } else if (
    [minimal, ...flipped.map(({ call }) => call), ...enumCalls].some(
      ({ body }) => body !== undefined
    )
  ) {
    fail('it sends a body only for some inputs', 'request_variant');
  }
  if (holdsNaN(request)) {
    fail('it changes an input before sending it (into a number)', 'template_filter');
  }
  const leftover = leftoverPlaceholder(request, context.placeholders);
  if (leftover) {
    fail(
      `it changes an input before sending it (${lookupToken(context.placeholders, leftover) ?? leftover})`,
      'template_filter'
    );
  }
  return { request, dropped, handlerDefaults };
};
