/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Where a variable sits in a server URL template. */
export interface TemplatePart {
  readonly variable: string;
  /** `host`: the whole host; `label`: in a host label; `path`: in a path segment. */
  readonly position: 'host' | 'label' | 'path';
  /** The variable is the whole label or segment, not part of one such as `api-{id}`. */
  readonly whole: boolean;
}

export type ParsedTemplate =
  | {
      readonly parts: readonly TemplatePart[];
      /** The last two labels of the host have no variable, as in `{subdomain}.zendesk.com`. */
      readonly fixedDomain: boolean;
    }
  | { readonly error: string };

const VARIABLE = /\{([a-z][a-zA-Z0-9]*)\}/g;
const WHOLE_VARIABLE = /^\{([a-z][a-zA-Z0-9]*)\}$/;
const LABEL = /^(?:[a-z0-9-]|\{[a-z][a-zA-Z0-9]*\})+$/;
const SEGMENT = /^(?:[A-Za-z0-9._~!$&'()*+,;=:@%-]|\{[a-z][a-zA-Z0-9]*\})*$/;

const partsOf = (piece: string, position: TemplatePart['position']): TemplatePart[] => {
  const whole = WHOLE_VARIABLE.test(piece);
  return [...piece.matchAll(VARIABLE)].map(([, variable]) => ({ variable, position, whole }));
};

/** Splits an `https://` server URL template into the variables it uses and where. */
export const parseUrlTemplate = (template: string): ParsedTemplate => {
  const match = /^https:\/\/([^/?#]+)(\/[^?#]*)?(\?[^#]*)?$/.exec(template);
  if (!match) {
    return { error: 'Write an https:// URL with no fragment.' };
  }
  const [, authority, path = '', query = ''] = match;
  if (query.includes('{')) {
    return { error: 'Variables cannot be used in the query string.' };
  }
  const [host, port, ...extra] = authority.split(':');
  if (extra.length > 0 || (port !== undefined && !/^\d{1,5}$/.test(port))) {
    return { error: 'The host can only be followed by a numeric port.' };
  }
  const segments = path.split('/').slice(1);
  if (!segments.every((segment) => SEGMENT.test(segment))) {
    return { error: 'A path segment holds an unbalanced brace or a reserved character.' };
  }
  const pathParts = segments.flatMap((segment) => partsOf(segment, 'path'));
  if (WHOLE_VARIABLE.test(host)) {
    return { parts: [...partsOf(host, 'host'), ...pathParts], fixedDomain: false };
  }
  const labels = host.split('.');
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label))) {
    return {
      error: 'The host must be lowercase DNS labels, each a literal or holding {variables}.',
    };
  }
  return {
    parts: [...labels.flatMap((label) => partsOf(label, 'label')), ...pathParts],
    fixedDomain: labels.slice(-2).every((label) => !label.includes('{')),
  };
};
