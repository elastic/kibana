/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';

export const whitespacesRegex = /\s+/;
export const newLineRegex = /\n/;
export const slashesRegex = /\/+/;
export const ampersandRegex = /&/;
export const equalsSignRegex = /=/;
export const questionMarkRegex = /\?/;
export const urlVariableTemplateRegex = /\${(\w+)}/;
export const dataVariableTemplateRegex = /"\${(\w+)}"/;
export const numberStartRegex = /[-\d]/;
export const digitRegex = /[\d]/;
export const lettersRegex = /[A-Za-z]/;
export const END_OF_URL_TOKEN = '__url_path_end__';

/*
 * This regex matches a string that has a method with a whitespace after it, for example "GET ".
 * In this case autocomplete suggestions should be triggered for an url.
 */
export const methodWhitespaceRegex = /^\s*(GET|POST|PUT|PATCH|DELETE)\s+$/i;
/*
 * This regex matches a string that starts with a method (optional whitespace before the method)
 */
export const startsWithMethodRegex = /^\s*(GET|POST|PUT|PATCH|DELETE)/i;
/*
 * This regex matches a string that has
 * a method and some parts of an url ending with a slash, a question mark or an equals sign,
 * for example "GET _search/", "GET _search?", "GET _search?param=".
 * In this case autocomplete suggestions should be triggered for an url part or param.
 */
export const methodWithUrlRegex = /^\s*(GET|POST|PUT|PATCH|DELETE)\s+[a-z0-9\/._\-?=&]*[?=\/]$/i;
/*
 * Matches a request line whose URL targets the Kibana API (`kbn:`) while being
 * typed or edited, so suggestions re-open mid-segment (e.g. after deleting chars).
 */
export const methodWithKibanaUrlRegex = /^\s*(GET|POST|PUT|PATCH|DELETE)\s+kbn:\S*$/i;
/*
 * This regex matches a string that has
 * optional whitespace characters and a double quote, for example `  "` or `  "cate`.
 * In this case autocomplete suggestions should be triggered for a property name.
 */
export const propertyNameRegex = /^\s*"[^"]*$/;
/*
 * This regex matches a string that has
 * a property name after the line start or a body delimiter, a colon and an optional double quote,
 * for example `{"query" : "`.
 * In this case autocomplete suggestions should be triggered for a property value.
 */
export const propertyValueRegex = /(?:^|[{\[,])\s*"[a-zA-Z0-9_]+"\s*:\s*"?$/;
/*
 * This regex matches a string that ends with an opening object/array or a comma.
 * In this case the cursor is at a new request-body completion position.
 */
export const lineEndsWithBodyContinuationRegex = /(?:\{|\[|,)\s*$/;
/*
 * Matches trimmed content that is only body closing tokens: an optional closing quote,
 * closing braces/brackets, and an optional trailing comma.
 */
export const onlyBodyClosingTokensRegex = /^"?[}\]\s]*,?$/;

/*
 * i18n for autocomplete labels
 */
export const i18nTexts = {
  method: i18n.translate('console.autocompleteSuggestions.methodLabel', {
    defaultMessage: 'method',
  }),
  endpoint: i18n.translate('console.autocompleteSuggestions.endpointLabel', {
    defaultMessage: 'endpoint',
  }),
  param: i18n.translate('console.autocompleteSuggestions.paramLabel', {
    defaultMessage: 'param',
  }),
  api: i18n.translate('console.autocompleteSuggestions.apiLabel', {
    defaultMessage: 'API',
  }),
};

export enum AutocompleteType {
  PATH = 'path',
  URL_PARAMS = 'url_params',
  METHOD = 'method',
  BODY = 'body',
}
