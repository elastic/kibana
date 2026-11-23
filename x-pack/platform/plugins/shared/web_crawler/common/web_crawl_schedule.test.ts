/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseYamlToJSONWithoutValidation } from '@kbn/workflows-yaml';
import type { WebCrawlScheduleRequest } from './types';
import { WEB_CRAWL_WORKFLOW_TAG, buildWebCrawlWorkflowYaml } from './web_crawl_schedule';
import { WEB_CRAWL_STEP_ID, webCrawlStepInputSchema } from './web_crawl_step';

const CRAWL_URL = 'https://www.elastic.co/docs';

const REQUEST: WebCrawlScheduleRequest = {
  url: CRAWL_URL,
  maxDepth: 3,
  maxDocuments: 250,
  every: 1,
  unit: 'd',
};

interface ParsedWorkflow {
  version: string;
  name: string;
  description: string;
  enabled: boolean;
  tags: string[];
  triggers: Array<{ type: string; with?: Record<string, unknown> }>;
  steps: Array<{ name: string; type: string; with: Record<string, unknown> }>;
}

const parse = (yaml: string): ParsedWorkflow => {
  const result = parseYamlToJSONWithoutValidation(yaml);
  if (!result.success) {
    throw result.error;
  }
  expect(result.document.errors).toEqual([]);
  return result.json as unknown as ParsedWorkflow;
};

const build = (overrides: Partial<WebCrawlScheduleRequest> = {}): ParsedWorkflow =>
  parse(buildWebCrawlWorkflowYaml({ ...REQUEST, ...overrides }));

describe('buildWebCrawlWorkflowYaml', () => {
  it('generates exactly this YAML for a crawl with every option', () => {
    expect(
      buildWebCrawlWorkflowYaml({
        ...REQUEST,
        includePaths: ['/docs', '/a: b'],
        excludePaths: ['/docs/internal'],
        indexName: 'product-docs',
        seedUrls: ['https://www.elastic.co/blog', 'https://example.org/?q=[1,2]#top'],
        sitemapUrls: ['https://www.elastic.co/sitemap.xml'],
        fileExtensions: ['pdf', 'docx'],
      })
    ).toMatchInlineSnapshot(`
      "version: \\"1\\"
      name: \\"Web crawl: https://www.elastic.co/docs\\"
      description: Crawls https://www.elastic.co/docs every 1d. Created from the web crawls page.
      enabled: true
      tags:
        - web-crawl
      triggers:
        - type: scheduled
          with:
            every: 1d
        - type: manual
      steps:
        - name: crawl
          type: webCrawl.run
          with:
            url: https://www.elastic.co/docs
            max_depth: 3
            max_documents: 250
            include_paths:
              - /docs
              - \\"/a: b\\"
            exclude_paths:
              - /docs/internal
            index_name: product-docs
            seed_urls:
              - https://www.elastic.co/blog
              - https://example.org/?q=[1,2]#top
            sitemap_urls:
              - https://www.elastic.co/sitemap.xml
            file_extensions:
              - pdf
              - docx
      "
    `);
  });

  it('builds an enabled, tagged workflow that crawls the site on a schedule and on demand', () => {
    const workflow = build();

    expect(workflow).toEqual({
      version: '1',
      name: `Web crawl: ${CRAWL_URL}`,
      description: `Crawls ${CRAWL_URL} every 1d. Created from the web crawls page.`,
      enabled: true,
      tags: [WEB_CRAWL_WORKFLOW_TAG],
      triggers: [{ type: 'scheduled', with: { every: '1d' } }, { type: 'manual' }],
      steps: [
        {
          name: 'crawl',
          type: WEB_CRAWL_STEP_ID,
          with: { url: CRAWL_URL, max_depth: 3, max_documents: 250 },
        },
      ],
    });
    expect(WEB_CRAWL_WORKFLOW_TAG).toBe('web-crawl');
    expect(WEB_CRAWL_STEP_ID).toBe('webCrawl.run');
  });

  it('repeats on the requested interval', () => {
    const { triggers, description } = build({ every: 12, unit: 'h' });

    expect(triggers[0]).toEqual({ type: 'scheduled', with: { every: '12h' } });
    expect(description).toContain('every 12h.');
  });

  it('writes everything a crawl can be given, in a step the workflow accepts', () => {
    const [{ with: input }] = build({
      maxDepth: 0,
      includePaths: ['/c', '/a', '/b'],
      excludePaths: ['/docs/internal'],
      indexName: 'product-docs',
      inferenceId: 'custom-jina',
      seedUrls: ['https://c.example.org/', 'https://a.example.org/', 'https://c.example.org/'],
      sitemapUrls: ['https://example.org/sitemap.xml'],
      fileExtensions: ['pdf'],
    }).steps;

    expect(input).toEqual({
      url: CRAWL_URL,
      max_depth: 0,
      max_documents: 250,
      include_paths: ['/c', '/a', '/b'],
      exclude_paths: ['/docs/internal'],
      index_name: 'product-docs',
      inference_id: 'custom-jina',
      seed_urls: ['https://c.example.org/', 'https://a.example.org/', 'https://c.example.org/'],
      sitemap_urls: ['https://example.org/sitemap.xml'],
      file_extensions: ['pdf'],
    });
    expect(webCrawlStepInputSchema.safeParse(input).success).toBe(true);
  });

  it.each([
    ['empty', []],
    ['not given', undefined],
  ])('leaves out the limits, index, paths and URLs that are %s', (_, list) => {
    const yaml = buildWebCrawlWorkflowYaml({
      url: CRAWL_URL,
      every: 1,
      unit: 'd',
      includePaths: list,
      excludePaths: list,
      seedUrls: list,
      sitemapUrls: list,
      fileExtensions: list,
    });

    expect(yaml).not.toMatch(/max_|index_name|inference_id|_paths|_urls|_extensions/);
    expect(parse(yaml).steps[0].with).toEqual({ url: CRAWL_URL });
  });

  it.each([
    ['maxDepth', 2, { max_depth: 2 }],
    ['includePaths', ['/docs'], { include_paths: ['/docs'] }],
    ['excludePaths', ['/blog'], { exclude_paths: ['/blog'] }],
    ['indexName', 'product-docs', { index_name: 'product-docs' }],
    ['inferenceId', 'custom-jina', { inference_id: 'custom-jina' }],
    ['seedUrls', ['https://example.org/'], { seed_urls: ['https://example.org/'] }],
    ['sitemapUrls', ['https://example.org/s.xml'], { sitemap_urls: ['https://example.org/s.xml'] }],
    ['fileExtensions', ['pdf', 'png'], { file_extensions: ['pdf', 'png'] }],
  ])('writes %s independently of the other options', (key, value, expected) => {
    const yaml = buildWebCrawlWorkflowYaml({ url: CRAWL_URL, every: 1, unit: 'd', [key]: value });

    expect(parse(yaml).steps[0].with).toEqual({ url: CRAWL_URL, ...expected });
  });

  describe('values that YAML could misread', () => {
    const TRICKY_URLS = [
      'https://example.com/a: b',
      'https://example.com/#fragment',
      'https://example.com/?q=[1,2]&filter={a:b}',
      `https://example.com/it's "quoted"`,
      'https://example.com/{{ inputs.secret }}',
      'https://example.com/a | b > c',
      'https://example.com/\nsteps: []',
      'https://example.com/ trailing ',
      'https://例え.jp/パス',
      '- not a url',
      '# comment',
    ];

    it.each(TRICKY_URLS)('round-trips %p as the URL, a start URL and a sitemap URL', (url) => {
      const { name, description, steps, triggers } = build({
        url,
        seedUrls: [url, 'https://example.org/'],
        sitemapUrls: [url],
      });

      expect(steps).toHaveLength(1);
      expect(triggers).toHaveLength(2);
      expect(steps[0].with.url).toBe(url);
      expect(steps[0].with.seed_urls).toEqual([url, 'https://example.org/']);
      expect(steps[0].with.sitemap_urls).toEqual([url]);
      expect(name).toBe(`Web crawl: ${url}`);
      expect(description).toBe(`Crawls ${url} every 1d. Created from the web crawls page.`);
    });

    it.each([
      '/a: b',
      '/#fragment',
      '/[1,2]',
      '/{{ inputs.secret }}',
      `/it's "quoted"`,
      '/- injected: true',
      '/docs\nsteps: []',
      '/ trailing ',
      '/*',
    ])('round-trips the path %p', (path) => {
      const { steps, triggers } = build({ includePaths: [path, '/docs'], excludePaths: [path] });

      expect(steps).toHaveLength(1);
      expect(triggers).toHaveLength(2);
      expect(steps[0].with.include_paths).toEqual([path, '/docs']);
      expect(steps[0].with.exclude_paths).toEqual([path]);
    });

    it.each([
      '123',
      'true',
      'null',
      'yes',
      '1e3',
      '0x1f',
      '2026-01-01',
      'a: b',
      '- docs',
      '{{ inputs.index }}',
      'docs\nsteps: []',
      ' padded ',
    ])('writes the index name %p as that string', (indexName) => {
      const { steps, triggers } = build({ indexName });

      expect(steps).toHaveLength(1);
      expect(triggers).toHaveLength(2);
      expect(steps[0].with.index_name).toBe(indexName);
    });

    it('writes the limits as numbers', () => {
      const [{ with: input }] = build().steps;

      expect(typeof input.max_depth).toBe('number');
      expect(typeof input.max_documents).toBe('number');
    });
  });
});
