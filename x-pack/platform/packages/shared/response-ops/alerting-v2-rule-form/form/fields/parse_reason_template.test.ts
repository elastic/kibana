/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseReasonTemplate } from './parse_reason_template';

describe('parseReasonTemplate', () => {
  it.each([
    'CPU on {{ data.host.name }} was {{ data.cpu_pct }}%',
    'Rule {{ rule.name }} tags: {{ rule.tags | join: ", " }}',
    '{% if data.cpu_pct > 90 %}critical{% else %}high{% endif %}',
    'plain text without variables',
  ])('accepts %p', (template) => {
    expect(parseReasonTemplate(template)).toEqual({ valid: true });
  });

  it('does not check variables: an unknown one is valid', () => {
    expect(parseReasonTemplate('{{ data.does_not_exist }}')).toEqual({ valid: true });
  });

  it.each([
    ['an unclosed output', '{{ data.x', 'not closed'],
    ['an unclosed tag', '{% if data.x %}a', 'not closed'],
    ['an unknown filter', '{{ data.x | upcasee }}', 'undefined filter: upcasee'],
  ])('rejects %s with the engine message', (_name, template, expected) => {
    const result = parseReasonTemplate(template);

    expect(result.valid).toBe(false);
    expect(result).toEqual(
      expect.objectContaining({ valid: false, message: expect.stringContaining(expected) })
    );
  });

  it.each([
    ['an unclosed output', 'hello {{ data.x', { begin: 6, end: 15 }],
    ['an unclosed tag', 'a\nb {% if data.x %}a', { begin: 4, end: 19 }],
    ['an unknown filter', 'line1\nCPU {{ data.x | upcasee }} ok', { begin: 10, end: 32 }],
    ['a stray closing tag', '{{ data.x }} {% endif %}', { begin: 13, end: 24 }],
  ])('reports the range of the token that failed for %s', (_name, template, range) => {
    expect(parseReasonTemplate(template)).toEqual(expect.objectContaining({ range }));
  });
});
