/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseYamlToJSONWithoutValidation } from '@kbn/workflows-yaml';
import type { WebCrawlScheduleRequest } from './types';
import { buildWebCrawlWorkflowYaml } from './web_crawl_schedule';
import { webCrawlStepInputSchema } from './web_crawl_step';

const CRAWL_URL = 'https://www.elastic.co/docs';

const REQUEST: WebCrawlScheduleRequest = {
  url: CRAWL_URL,
  inferenceId: '.jina-reader',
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
            inference_id: .jina-reader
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
      inferenceId: '.jina-reader',
      every: 1,
      unit: 'd',
      includePaths: list,
      excludePaths: list,
      seedUrls: list,
      sitemapUrls: list,
      fileExtensions: list,
    });

    expect(yaml).not.toMatch(/max_|index_name|_paths|_urls|_extensions/);
    expect(parse(yaml).steps[0].with).toEqual({ url: CRAWL_URL, inference_id: '.jina-reader' });
  });
});
