/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createRecordingAxiosClient } from '@kbn/connector-specs/src/lib/recording_axios_client';
import { loadFixture } from './__fixtures__/load_fixture';
import { executeDeclarativeRequest } from './execute_declarative_request';
import { parseDeclarativeConnectorSpec } from './parse_declarative_connector_spec';
import { renderTemplateValue, renderUrlTemplate, TemplateRenderError } from './render_template';
import { usesTemplateFilters } from './template_filters';

const context = {
  input: {
    tags: ['a', 'b'],
    name: 'Ada Lovelace',
    start: '2024-01-02T03:04:05Z',
    uuid: '9f0a',
    host: 'attacker.example',
  },
  config: { baseUrl: 'https://api.example' },
};

describe('renderTemplateValue with filters', () => {
  it('renders the three issue examples', () => {
    expect(renderTemplateValue("{{ input.tags | join(',') }}", context)).toBe('a,b');
    expect(renderTemplateValue("/pipelines/{{ input.uuid | wrap('{', '}') }}", context)).toBe(
      '/pipelines/{9f0a}'
    );
    expect(renderTemplateValue('{{ input.start | epochSeconds }}', context)).toBe(1704164645);
  });

  it('keeps a native type only for a whole-value template', () => {
    expect(renderTemplateValue('{{ input.start | epochSeconds }}', context)).toBe(1704164645);
    expect(renderTemplateValue('{{ input.start | epochMillis }}', context)).toBe(1704164645000);
    expect(renderTemplateValue('since {{ input.start | epochSeconds }}', context)).toBe(
      'since 1704164645'
    );
    expect(renderTemplateValue('{{ input.tags | json }}', context)).toBe('["a","b"]');
    expect(renderTemplateValue('{{ input.name | upper }}', context)).toBe('ADA LOVELACE');
  });

  it('applies filters to config values and nested objects and arrays', () => {
    expect(
      renderTemplateValue(
        { a: ['{{ input.name | lower }}'], b: { c: '{{ config.baseUrl | upper }}' } },
        context
      )
    ).toEqual({ a: ['ada lovelace'], b: { c: 'HTTPS://API.EXAMPLE' } });
  });

  it('drops the key when a filtered optional input is unset, even in a chain', () => {
    expect(
      renderTemplateValue(
        { keep: '{{ input.name | lower }}', gone: "{{ input.missing? | join(',') | upper }}" },
        context
      )
    ).toEqual({ keep: 'ada lovelace' });
  });

  it('filters a set optional input', () => {
    expect(renderTemplateValue({ a: "{{ input.tags? | join('+') }}" }, context)).toEqual({
      a: 'a+b',
    });
  });

  it('still refuses optional templates outside exact object values', () => {
    expect(() => renderTemplateValue("x {{ input.tags? | join(',') }}", context)).toThrow(
      /Optional templates are only supported/
    );
    expect(() => renderTemplateValue("{{ input.missing? | join(',') }}", context)).toThrow(
      /Optional templates are only supported/
    );
  });

  it('refuses a missing required input before running the filter', () => {
    expect(() => renderTemplateValue("{{ input.missing | join(',') }}", context)).toThrow(
      /did not resolve to a value/
    );
  });

  it('reports a filter type error with the template path', () => {
    expect(() => renderTemplateValue("{{ input.name | join(',') }}", context)).toThrow(
      new TemplateRenderError(
        'Declarative template "input.name": Filter "join" expects an array but received string.'
      )
    );
    expect(() => renderTemplateValue("a {{ input.start | join(',') }}", context)).toThrow(
      TemplateRenderError
    );
  });

  it('renders literal braces', () => {
    expect(renderTemplateValue("{{ '{{' }}{{ input.name }}{{ '}}' }}", context)).toBe(
      '{{Ada Lovelace}}'
    );
    expect(renderTemplateValue("{{ '{{' }}", context)).toBe('{{');
    expect(renderTemplateValue('{"a": {"b": 1}', context)).toBe('{"a": {"b": 1}');
  });

  it('does not re-render values that contain braces', () => {
    expect(
      renderTemplateValue('x {{ input.t }}', { ...context, input: { t: '{{ config }}' } })
    ).toBe('x {{ config }}');
  });
});

describe('renderUrlTemplate with filters', () => {
  it('filters first, then percent-encodes the result', () => {
    expect(renderUrlTemplate("/pipelines/{{ input.uuid | wrap('{', '}') }}", context)).toBe(
      '/pipelines/%7B9f0a%7D'
    );
    expect(renderUrlTemplate("/t/{{ input.tags | join(',') }}", context)).toBe('/t/a%2Cb');
    expect(renderUrlTemplate('/s/{{ input.start | epochSeconds }}', context)).toBe('/s/1704164645');
  });

  it('cannot smuggle path, query, authority or fragment characters', () => {
    const hostile = { input: { v: '../x?y=1#z@evil.example/\\' }, config: {} };
    for (const template of [
      '/a/{{ input.v }}',
      "/a/{{ input.v | wrap('', '') }}",
      '/a/{{ input.v | lower }}',
      '/a/{{ input.v | upper }}',
      '/a/{{ input.v | urlencode }}',
      "/a/{{ input.v | json | wrap('/', '/') }}",
    ]) {
      const rendered = renderUrlTemplate(template, hostile);
      expect(rendered.slice('/a/'.length)).not.toMatch(/[/?#@\\]/);
    }
    expect(renderUrlTemplate('/a/{{ input.v | urlencode }}', hostile)).toContain('%252F');
  });

  it('refuses a filter that yields a dot segment', () => {
    expect(() =>
      renderUrlTemplate("/a/{{ input.d | wrap('', '') }}", { input: { d: '..' }, config: {} })
    ).toThrow(/dot path segment/);
    expect(() =>
      renderUrlTemplate('/a/{{ input.d | lower }}', { input: { d: '.' }, config: {} })
    ).toThrow(/dot path segment/);
  });

  it('refuses a filter result that is not a scalar and optional templates', () => {
    expect(() => renderUrlTemplate('/a/{{ input.tags }}', context)).toThrow(/scalar/);
    expect(() => renderUrlTemplate("/a/{{ input.tags? | join(',') }}", context)).toThrow(
      /not supported in URLs/
    );
  });

  it('keeps literal brace escapes as authored', () => {
    expect(renderUrlTemplate("/a{{ '{{' }}b", context)).toBe('/a{{b');
  });
});

describe('executeDeclarativeRequest with filters', () => {
  const connector = parseDeclarativeConnectorSpec(loadFixture('template_filters-1.0.yaml'));
  const config = { baseUrl: 'https://api.example' };

  const run = async (
    request: Parameters<typeof executeDeclarativeRequest>[0]['request'],
    input: Record<string, unknown>,
    cfg: Record<string, unknown> = config
  ) => {
    const { client } = createRecordingAxiosClient({}, () => ({
      data: {},
      status: 200,
      headers: {},
    }));
    const requestSpy = jest.spyOn(client, 'request');
    await executeDeclarativeRequest({ client, request, input, config: cfg });
    return requestSpy.mock.calls[0][0];
  };

  it('parses the fixture and detects the feature', () => {
    expect(usesTemplateFilters(connector)).toBe(true);
  });

  it('sends Datadog style joined tags', async () => {
    const call = await run(connector.actions.submitMetric.request, { tags: ['env:prod', 'a'] });
    expect(call?.params).toEqual({ tags: 'env:prod,a' });
  });

  it('sends the Bitbucket style wrapped uuid inside the path segment', async () => {
    const call = await run(connector.actions.getPipeline.request, { pipelineUuid: 'abc-1' });
    expect(call?.url).toBe('https://api.example/pipelines/%7Babc-1%7D');
  });

  it('sends CloudWatch style epoch numbers and drops unset optional keys', async () => {
    const call = await run(connector.actions.getLogs.request, {
      startTime: '2024-01-02T03:04:05Z',
    });
    expect(call?.data).toEqual({
      startTime: 1704164645,
      label: 'window 1704164645000',
      note: '{{not a template}}',
    });
    const withEnd = await run(connector.actions.getLogs.request, {
      startTime: '2024-01-02T03:04:05Z',
      endTime: '2024-01-02T03:05:05Z',
    });
    expect(withEnd?.data).toEqual(expect.objectContaining({ endTime: 1704164705 }));
  });

  it('surfaces a run time type error', async () => {
    await expect(run(connector.actions.submitMetric.request, { tags: 'a,b' })).rejects.toThrow(
      /Filter "join" expects an array/
    );
  });

  describe('origin safety', () => {
    const hostile = 'evil.example/x@evil.example:8080#';

    it.each([
      'https://api.example/{{ input.v | upper }}',
      "https://api.example/{{ input.v | wrap('/', '/') }}",
      '{{ config.baseUrl }}/x/{{ input.v | urlencode }}',
      "{{ config.baseUrl }}/x/{{ input.v | lower | wrap('@', '') }}",
    ])('keeps the origin for %s', async (url) => {
      const call = await run({ method: 'GET', url }, { v: hostile });
      expect(new URL(String(call?.url)).origin).toBe('https://api.example');
    });

    it('keeps the origin for baseUrl plus path', async () => {
      const call = await run(
        { method: 'GET', baseUrl: '{{ config.baseUrl }}', path: "/{{ input.v | wrap('//', '') }}" },
        { v: hostile }
      );
      expect(new URL(String(call?.url)).origin).toBe('https://api.example');
    });

    it.each([
      'https://{{ input.v | lower }}/x',
      "https://{{ input.v | wrap('api.', '') }}.example/x",
      "https://api.example@{{ input.v | wrap('', '') }}/x",
      "https:{{ input.v | wrap('//', '') }}/x",
      '{{ input.v | lower }}/x',
      '{{ input.v }}',
    ])('refuses a filtered template in the origin of %s', async (url) => {
      await expect(run({ method: 'GET', url }, { v: 'evil.example' })).rejects.toThrow(
        /cannot control the URL origin/
      );
    });

    it('refuses filters on config.baseUrl', async () => {
      await expect(
        run({ method: 'GET', url: '{{ config.baseUrl | lower }}/x' }, {})
      ).rejects.toThrow(/cannot control the URL origin/);
      await expect(
        run({ method: 'GET', baseUrl: '{{ config.baseUrl | lower }}', path: '/x' }, {})
      ).rejects.toThrow(/exact config\.baseUrl/);
    });

    it('supports a literal brace escape in a URL path without changing the origin', async () => {
      const call = await run({ method: 'GET', url: "https://api.example/a{{ '{{' }}b" }, {});
      expect(new URL(String(call?.url)).origin).toBe('https://api.example');
    });
  });
});

describe('parseDeclarativeConnectorSpec with filters', () => {
  const spec = (requestYaml: string) => `schemaVersion: 1
id: .test
version: 1.0
metadata:
  displayName: Test
  description: Test connector
  minimumLicense: basic
  supportedFeatureIds:
    - workflows
config:
  type: object
  additionalProperties: false
auth:
  types:
    - none
actions:
  ping:
    input:
      type: object
      additionalProperties: false
    request:
${requestYaml}
test:
  request:
    method: GET
    url: https://example.com/health
`;

  it('parses the fixture', () => {
    const parsed = parseDeclarativeConnectorSpec(loadFixture('template_filters-1.0.yaml'));
    expect(Object.keys(parsed.actions)).toEqual(['submitMetric', 'getPipeline', 'getLogs']);
  });

  it.each([
    ['{{ input.x | nope }}', /Action "ping".*unknown filter "nope"/],
    ['{{ input.x | join }}', /Action "ping".*"join" takes 1 argument but received 0/],
    ["{{ input.x | lower('a') }}", /"lower" takes 0 arguments but received 1/],
    ['{{ input.x | join(input.y) }}', /quoted strings or numbers/],
    ['{{ secrets.x | lower }}', /may only read from input or config/],
    ['{{ input.__proto__ | lower }}', /unsafe path segment/],
    ['{ "a": 1 }}', /malformed template placeholder/],
  ])('refuses %s with a clear error', (value, message) => {
    const raw = spec(`      method: GET
      url: "https://example.com/${value.replace(/"/g, "'")}"`);
    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(message);
  });

  it('accepts literal braces through the escape and refuses bare double braces', () => {
    const ok = spec(`      method: POST
      url: https://example.com
      body:
        text: "{\\"a\\": {\\"b\\": 1{{ '}}' }}"`);
    expect(() => parseDeclarativeConnectorSpec(ok)).not.toThrow();
    const bad = spec(`      method: POST
      url: https://example.com
      body:
        text: '{"a": {"b": 1}}'`);
    expect(() => parseDeclarativeConnectorSpec(bad)).toThrow(/malformed template placeholder/);
  });

  it('refuses a filter in a request key', () => {
    const raw = spec(`      method: POST
      url: https://example.com
      body:
        "{{ input.x | lower }}": value`);
    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(/request keys cannot contain/);
  });

  it('does not report plain specs as using filters', () => {
    expect(
      usesTemplateFilters(parseDeclarativeConnectorSpec(loadFixture('abuseipdb-1.1.yaml')))
    ).toBe(false);
  });
});
