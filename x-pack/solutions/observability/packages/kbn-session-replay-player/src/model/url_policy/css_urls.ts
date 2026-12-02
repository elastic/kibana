/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UrlAllowance } from './allowed_urls';

const CSS_ESCAPE = /\\([0-9a-fA-F]{1,6})\s?|\\([\s\S])/g;
/** A comment, including an unterminated one, which a browser reads up to the end of the input. */
const CSS_COMMENT = /\/\*[\s\S]*?(?:\*\/|$)/g;
const FETCH_TOKEN = /@import|url\(|image-set\(|(?:^|[^\w-])src\(/gi;
const URL_FUNCTION = /(url|src)\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)"']*))\s*\)/gi;
const IMPORT_RULE = /@import\s+(?:url\([^)]*\)|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')[^;{}]*;?/gi;
const IMAGE_SET_START = /(?:-webkit-)?image-set\(/gi;
const REMAINING_FETCH = /@import|image-set\(/i;

const unescapeCss = (css: string): string =>
  css.replace(CSS_ESCAPE, (_match, hex: string | undefined, literal: string | undefined) => {
    if (hex !== undefined) {
      const codePoint = parseInt(hex, 16);
      return codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : '';
    }
    return literal ?? '';
  });

/** `url(#gradient)` names an element of the document itself, as SVG paint, filters and masks do. */
const isSameDocumentReference = (url: string): boolean => url.trim().startsWith('#');

const countFetchTokens = (css: string): number => css.match(FETCH_TOKEN)?.length ?? 0;

/**
 * Index just past the parenthesis that closes the call whose argument list starts at `from`, or -1
 * when it never closes. Parentheses inside quoted strings do not count.
 */
const findCallEnd = (css: string, from: number): number => {
  let depth = 1;
  let quote: string | undefined;
  for (let index = from; index < css.length; index++) {
    const char = css[index];
    if (char === '\\') {
      index++;
    } else if (quote) {
      quote = char === quote ? undefined : quote;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '(') {
      depth++;
    } else if (char === ')' && --depth === 0) {
      return index + 1;
    }
  }
  return -1;
};

/** Replaces every `image-set()` call, however deeply its arguments nest, with `none`. */
const removeImageSets = (css: string): string => {
  let result = '';
  let copiedTo = 0;
  IMAGE_SET_START.lastIndex = 0;
  for (let match = IMAGE_SET_START.exec(css); match; match = IMAGE_SET_START.exec(css)) {
    const end = findCallEnd(css, match.index + match[0].length);
    result += `${css.slice(copiedTo, match.index)}none`;
    // A call that never closes swallows the rest of the string, as it does in a browser.
    copiedTo = end === -1 ? css.length : end;
    IMAGE_SET_START.lastIndex = copiedTo;
  }
  return result + css.slice(copiedTo);
};

/**
 * Removes the parts of a CSS string that fetch remote content: `@import`, `image-set()`, and
 * `url()` / `src()` whose target is not allowed. Allowed URLs are kept.
 *
 * Comments are removed first, because a browser reads an `@import` rule or a `url()` call with a
 * comment between its tokens as if the comment were not there. The string is dropped entirely,
 * not rewritten, when a fetching token survives the rewrite: one hidden by escape sequences, an
 * `@import` or `image-set()` the rewrite did not recognise, or a `url()` / `src()` of a form it
 * does not parse.
 */
export const neutralizeCss = (css: string, allowance: UrlAllowance): string => {
  const uncommented = css.replace(CSS_COMMENT, ' ');
  if (countFetchTokens(uncommented) === 0 && !uncommented.includes('\\')) {
    return uncommented;
  }

  const rewritten = removeImageSets(uncommented.replace(IMPORT_RULE, '')).replace(
    URL_FUNCTION,
    (
      match: string,
      _name: string,
      doubleQuoted: string | undefined,
      singleQuoted: string | undefined,
      bare: string | undefined
    ) => {
      const target = unescapeCss(doubleQuoted ?? singleQuoted ?? bare ?? '');
      return isSameDocumentReference(target) || allowance.isAllowedImageUrl(target)
        ? match
        : 'none';
    }
  );

  const unescaped = unescapeCss(rewritten);
  const hidden = countFetchTokens(unescaped) > countFetchTokens(rewritten);
  const unrecognised =
    REMAINING_FETCH.test(unescaped) || countFetchTokens(rewritten.replace(URL_FUNCTION, '')) > 0;
  return hidden || unrecognised ? '' : rewritten;
};
