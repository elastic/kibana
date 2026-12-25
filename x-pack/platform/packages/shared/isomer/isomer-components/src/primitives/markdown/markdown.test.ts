/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { createIsomerRuntime } from '@elastic/isomer-runtime';
import { componentsPack } from '../../pack';
import type { MarkdownNode } from '.';

const { surfaces, validate } = createIsomerRuntime({ packs: [componentsPack] });

const node = (text: string): MarkdownNode => ({ type: 'markdown', text });
const view = (text: string) => ({ type: 'view' as const, body: [node(text)] });
const react = (text: string) => renderToStaticMarkup(surfaces.react.renderNode(node(text)));
// The element structure, without the classes the pack styles each element with.
const structure = (text: string) =>
  react(text).replace(/ class="componentsMarkdown[A-Za-z]*-[^"]*"/g, '');
const html = (text: string) => surfaces.html.render(view(text)).html;

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

describe('markdown', () => {
  it('rejects empty text', () => {
    expect(validate(view('')).errors.map(({ path }) => path)).toEqual(['body[0].text']);
  });

  it('clamps drawn prose to its lines', () => {
    const clamped: MarkdownNode = { type: 'markdown', text: 'Long prose.', lines: 2 };
    const tooMany = { type: 'markdown', text: 'A', lines: 4 };

    expect(renderToStaticMarkup(surfaces.react.renderNode(clamped))).toMatch(
      /^<div class="componentsMarkdown-root componentsLineClamp-lines2">/
    );
    expect(validate({ type: 'view', body: [tooMany] }).valid).toBe(false);
  });

  it.each([1, 2, 3] as const)('lifts a %i-line clamp while a link has keyboard focus', (lines) => {
    const clamped: MarkdownNode = {
      ...node('First.\n\n[Second](https://www.elastic.co)'),
      lines,
    };
    const { html: markup } = surfaces.html.render({ type: 'view', body: [clamped] });
    const rule = (selector: string) => markup.split(`.${selector}{`)[1]?.split('}')[0];

    expect(rule(`componentsLineClamp-lines${lines}`)).toContain(`-webkit-line-clamp:${lines}`);
    expect(rule(`componentsLineClamp-lines${lines}:has(:focus-visible)`)).toBe(
      'overflow:visible;-webkit-line-clamp:none'
    );
  });

  it('renders GFM tables and emphasis to React', () => {
    const markup = structure('**bold**\n\n| a | b |\n| - | - |\n| 1 | 2 |');

    expect(markup).toContain('<strong>bold</strong>');
    expect(markup).toContain('<table>');
  });

  it('renders raw HTML as text and drops unsafe links in React', () => {
    const markup = react('<script>alert(1)</script> [x](data:text/html,hi)');

    expect(markup).not.toContain('<script');
    expect(markup).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(markup).not.toContain('data:');
  });

  it('renders headings, code, and tight and loose lists to React', () => {
    expect(structure('## Title')).toContain('<h2>Title</h2>');
    expect(structure('```js\nconst a = 1;\n```')).toContain(
      '<pre><code class="language-js">const a = 1;</code></pre>'
    );
    expect(structure('- a\n- b')).toContain('<ul><li>a</li><li>b</li></ul>');
    expect(structure('- a\n\n- b')).toContain('<li><p>a</p></li>');
    expect(structure('3. a\n4. b')).toContain('<ol start="3">');
  });

  it('classes each element by its type, heading depth and list nesting', () => {
    const markup = react('## Title\n\n1. a\n   1. b\n      1. c\n\n```\nx\n```');

    expect(markup).toContain(
      '<h2 class="componentsMarkdownHeading-base componentsMarkdownHeading-spaced componentsMarkdownHeading-level2">'
    );
    expect(markup).toContain(
      '<ol class="componentsMarkdownList-base componentsMarkdownList-topLevel componentsMarkdownList-ordered">'
    );
    expect(markup).toContain(
      '<ol class="componentsMarkdownList-base componentsMarkdownList-nested componentsMarkdownList-orderedNested">'
    );
    expect(markup).toContain(
      '<ol class="componentsMarkdownList-base componentsMarkdownList-nested componentsMarkdownList-orderedDeep">'
    );
    expect(markup).toContain('<pre class="componentsMarkdownCode-block"><code>x</code></pre>');
    expect(react('Text[^a].\n\n[^a]: Alpha.')).toMatch(
      /<sup class="componentsMarkdownLink-base"><a [^>]*>1<\/a><\/sup>.*<a [^>]*data-footnote-backref[^>]*class="componentsMarkdownLink-base"/
    );
    expect(react('# Title')).toContain(
      '<h1 class="componentsMarkdownHeading-base componentsMarkdownHeading-level1">'
    );
  });

  it('renders task list items as disabled checkboxes', () => {
    const markup = react('- [x] done');

    expect(markup).toMatch(/<input type="checkbox"[^>]* disabled=""[^>]* checked=""\/> done/);
  });

  it('resolves reference links through their definitions', () => {
    const markup = structure('[docs][1]\n\n[1]: https://www.elastic.co "Elastic"');

    expect(markup).toContain('<a href="https://www.elastic.co" title="Elastic">docs</a>');
    expect(react('[docs][missing]')).not.toContain('<a');
  });

  it('resolves duplicate definitions to the first one', () => {
    const markup = structure(
      '[docs][x]\n\n[x]: https://first.example\n[x]: https://second.example'
    );

    expect(markup).toContain('<a href="https://first.example">docs</a>');
    expect(markup).not.toContain('second.example');
  });

  it('renders each table row at the header width', () => {
    const markup = structure('| a | b |\n| - | - |\n| 1 |\n| 1 | 2 | 3 |');

    expect(markup).toContain('<tr><td>1</td><td></td></tr>');
    expect(markup).toContain('<tr><td>1</td><td>2</td></tr>');
  });

  it('renders footnotes as numbered references with their definitions after the content', () => {
    const markup = structure('Text[^a].\n\n[^a]: Alpha.');

    expect(markup).toMatch(/<p>Text<sup><a [^>]*data-footnote-ref[^>]*>1<\/a><\/sup>\.<\/p>/);
    expect(markup).toMatch(/<section class="footnotes"[^>]*><ol><li [^>]*><p>Alpha\. /);
  });

  it('never loads react-markdown, which the server build cannot require', () => {
    jest.isolateModules(() => {
      jest.doMock('react-markdown', () => {
        throw new Error('react-markdown was loaded');
      });
      expect(() => jest.requireActual('.')).not.toThrow();
    });
  });

  it('uses the asset policy for images and the navigation policy for links', () => {
    const image = `![dot](${PNG})`;
    const link = `[dot](${PNG})`;

    expect(react(image)).toContain(`src="${PNG}"`);
    expect(html(image)).toContain(`src="${PNG}"`);
    expect(react(link)).not.toContain(PNG);
    expect(html(link)).not.toContain(PNG);
    expect(surfaces.markdown.render(view(image))).toContain(PNG);
  });

  it('keeps a destination the parser has already decoded once', () => {
    const text = '[ok](https://example.com/?a=&amp;lt;x&amp;gt;)';
    const href = 'href="https://example.com/?a=&amp;lt;x&amp;gt;"';

    expect(react(text)).toContain(href);
    expect(html(text)).toContain(href);
    expect(react('[ok](https://example.com/?a=1&b=2)')).toContain(
      'href="https://example.com/?a=1&amp;b=2"'
    );
    expect(surfaces.markdown.render(view(text))).toContain(
      'https://example.com/?a=&amp;lt;x&amp;gt;'
    );
  });

  it('renders source past the parse budget as inert text', () => {
    const quoted = `${'> '.repeat(3000)}x`;
    const hostile = `<script>alert(1)</script>${'a'.repeat(20_000)}`;

    expect(react(quoted)).not.toContain('<blockquote');
    expect(react(quoted)).toContain('&gt; ');
    expect(react(quoted)).toContain('x');
    expect(html(quoted)).not.toContain('<blockquote');
    expect(react(hostile)).not.toContain('<script');
    expect(html(hostile)).not.toContain('<script');
    expect(react(`${'*'.repeat(3000)}x`)).not.toContain('<strong');
    expect(react('> x')).toContain('<blockquote');
  });

  it('renders a GFM table as a Slack table block', () => {
    const { blocks } = surfaces.slack.render(view('| a | b |\n| - | - |\n| 1 | 2 |'));

    expect(blocks.map(({ type }) => type)).toContain('table');
  });

  it('keeps the source on text and markdown', () => {
    expect(surfaces.text.render(view('There are **3** alerts.'))).toContain(
      'There are **3** alerts.'
    );
    expect(surfaces.markdown.render(view('There are **3** alerts.'))).toContain(
      'There are **3** alerts.'
    );
  });
});
