/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { dataParseXmlStepDefinition } from './data_parse_xml_step';
import { MAX_XML_DEPTH, MAX_XML_ELEMENTS } from './xml_utils';
import type { StepHandlerContext } from '../../step_registry/types';

describe('dataParseXmlStepDefinition', () => {
  const createMockContext = (
    config: { source: unknown },
    input: Record<string, unknown> = {}
  ): StepHandlerContext<any, any> => ({
    config,
    input,
    rawInput: input as any,
    contextManager: {
      getContext: jest.fn(),
      getFakeRequest: jest.fn(),
      getScopedEsClient: jest.fn(),
      renderInputTemplate: jest.fn((val) => val),
      callKibanaApi: jest.fn(),
    },
    logger: {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    },
    abortSignal: new AbortController().signal,
    stepId: 'test-parse-xml-step',
    stepType: 'data.parseXml',
  });

  const parse = (source: unknown, format?: string) =>
    dataParseXmlStepDefinition.handler(createMockContext({ source }, format ? { format } : {}));

  const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>AWS Health</title>
    <link>https://health.aws.amazon.com</link>
    <description>Service status</description>
    <atom:link href="https://status.aws.amazon.com/rss/all.rss" rel="self"/>
    <item>
      <title>Increased API Error Rates</title>
      <link>https://health.aws.amazon.com/#ec2</link>
      <description><![CDATA[<p>We are investigating</p>]]></description>
      <pubDate>Tue, 10 Jun 2025 04:00:00 GMT</pubDate>
      <guid isPermaLink="false">ec2-us-east-1-1</guid>
      <category>ec2</category>
      <category domain="region">us-east-1</category>
    </item>
    <item><title>Resolved</title></item>
  </channel>
</rss>`;

  const atom = `<feed xmlns="http://www.w3.org/2005/Atom">
  <title type="text">GitHub Status</title>
  <subtitle>Incident history</subtitle>
  <link rel="self" href="https://www.githubstatus.com/history.atom"/>
  <link rel="alternate" href="https://www.githubstatus.com"/>
  <entry>
    <id>tag:githubstatus.com,2005:Incident/1</id>
    <title>Degraded Actions</title>
    <link href="https://www.githubstatus.com/incidents/1"/>
    <updated>2025-06-10T05:00:00Z</updated>
    <content type="html">&lt;p&gt;Resolved&lt;/p&gt;</content>
    <category term="actions"/>
  </entry>
</feed>`;

  it('keeps attributes, repeated elements, text, and prefixed names', async () => {
    const result = await parse(
      '<alerts xmlns:x="urn:x"><alert id="1" x:sev="high">web-1</alert><alert id="2"><host>db-1</host>note</alert><x:meta/></alerts>'
    );

    expect(result.output).toEqual({
      alerts: {
        '@': { 'xmlns:x': 'urn:x' },
        alert: [
          { '#text': 'web-1', '@': { id: '1', 'x:sev': 'high' } },
          { '#text': 'note', '@': { id: '2' }, host: ['db-1'] },
        ],
        'x:meta': [''],
      },
    });
  });

  it('normalizes an RSS 2.0 feed', async () => {
    const result = await parse(rss, 'rss');

    expect(result.output).toEqual({
      format: 'rss',
      feed: {
        title: 'AWS Health',
        link: 'https://health.aws.amazon.com',
        description: 'Service status',
      },
      items: [
        {
          title: 'Increased API Error Rates',
          link: 'https://health.aws.amazon.com/#ec2',
          description: '<p>We are investigating</p>',
          published_at: '2025-06-10T04:00:00.000Z',
          guid: 'ec2-us-east-1-1',
          categories: ['ec2', 'us-east-1'],
          raw: expect.objectContaining({ pubDate: ['Tue, 10 Jun 2025 04:00:00 GMT'] }),
        },
        {
          title: 'Resolved',
          link: null,
          description: null,
          published_at: null,
          guid: null,
          categories: [],
          raw: { title: ['Resolved'] },
        },
      ],
    });
  });

  it('normalizes an Atom feed', async () => {
    const result = await parse(atom, 'atom');

    expect(result.output).toEqual({
      format: 'atom',
      feed: {
        title: 'GitHub Status',
        link: 'https://www.githubstatus.com',
        description: 'Incident history',
      },
      items: [
        {
          title: 'Degraded Actions',
          link: 'https://www.githubstatus.com/incidents/1',
          description: '<p>Resolved</p>',
          published_at: '2025-06-10T05:00:00.000Z',
          guid: 'tag:githubstatus.com,2005:Incident/1',
          categories: ['actions'],
          raw: expect.objectContaining({ id: ['tag:githubstatus.com,2005:Incident/1'] }),
        },
      ],
    });
  });

  it('reads RSS 1.0 items next to the channel', async () => {
    const result = await parse(
      '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>CVE feed</title></channel><item rdf:about="urn:cve:2025-1"><title>CVE-2025-1</title><dc:date>2025-06-10</dc:date></item></rdf:RDF>',
      'rss'
    );

    expect(result.output).toMatchObject({
      format: 'rss',
      feed: { title: 'CVE feed' },
      items: [
        { title: 'CVE-2025-1', published_at: '2025-06-10T00:00:00.000Z', guid: 'urn:cve:2025-1' },
      ],
    });
  });

  it('detects the feed format with auto and keeps unparseable dates', async () => {
    expect((await parse(atom, 'auto')).output).toMatchObject({ format: 'atom' });
    const result = await parse(rss.replace('Tue, 10 Jun 2025 04:00:00 GMT', 'soon'), 'auto');
    expect(result.output).toMatchObject({ format: 'rss', items: [{ published_at: 'soon' }, {}] });
  });

  it('rejects a document that is not the requested feed format', async () => {
    expect((await parse(atom, 'rss')).error?.message).toBe('Source is not an RSS feed');
    expect((await parse(rss, 'atom')).error?.message).toBe('Source is not an Atom feed');
    expect((await parse('<alerts/>', 'auto')).error?.message).toBe(
      'Source is not an RSS or Atom feed'
    );
  });

  it('reports malformed XML with a one-based line and column', async () => {
    const result = await parse('<alerts>\n  <alert></alerts>');

    expect(result.error?.message).toBe('Invalid XML: Unexpected close tag at line 2, column 18');
  });

  it('never expands DTD or external entities', async () => {
    for (const source of [
      '<!DOCTYPE x [<!ENTITY a "expanded">]><x>&a;</x>',
      '<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><x>&a;</x>',
    ]) {
      expect((await parse(source)).error?.message).toMatch(
        /^Invalid XML: Invalid character entity/
      );
    }
  });

  it('rejects element names inherited from Object.prototype', async () => {
    const result = await parse('<x><constructor>1</constructor></x>');

    expect(result.error?.message).toBe('Invalid XML: Unsupported element name "constructor"');
  });

  it('enforces the depth and element limits', async () => {
    const tooDeep = '<a>'.repeat(MAX_XML_DEPTH + 1) + '</a>'.repeat(MAX_XML_DEPTH + 1);
    expect((await parse(tooDeep)).error?.message).toBe(
      `XML exceeds the maximum depth of ${MAX_XML_DEPTH}`
    );
    expect(
      (await parse('<a>'.repeat(MAX_XML_DEPTH) + '</a>'.repeat(MAX_XML_DEPTH))).output
    ).toBeDefined();
    expect((await parse(`<r>${'<i/>'.repeat(MAX_XML_ELEMENTS)}</r>`)).error?.message).toBe(
      `XML exceeds the maximum of ${MAX_XML_ELEMENTS} elements`
    );
  });

  it('rejects empty, non-string, and oversized sources', async () => {
    expect((await parse('  ')).error?.message).toBe(
      'Invalid XML: the document has no root element'
    );
    expect((await parse({ a: 1 })).error?.message).toBe('Source must be an XML string');
    expect((await parse(`<a>${'x'.repeat(1024 * 1024)}</a>`)).error?.message).toBe(
      'Source exceeds maximum allowed size of 1 MB'
    );
  });
});
