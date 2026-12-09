/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createUrlAllowance } from './allowed_urls';
import { neutralizeCss } from './css_urls';

const allowance = createUrlAllowance(['https://cdn.shop.example']);
const neutralize = (css: string) => neutralizeCss(css, allowance);

describe('neutralizeCss', () => {
  it('leaves CSS without fetching tokens untouched', () => {
    const css = '.a:hover{color:red}.md\\:flex{display:flex}';

    expect(neutralize(css)).toBe(css);
  });

  it.each([
    ['unquoted', '.a{background:url(https://evil.example/x.png)}'],
    ['double quoted', '.a{background:url("https://evil.example/x.png")}'],
    ['single quoted', ".a{background:url('https://evil.example/x.png')}"],
    ['spaced', '.a{background:url(  https://evil.example/x.png  )}'],
    ['uppercase', '.a{background:URL(https://evil.example/x.png)}'],
    ['relative', '.a{background:url(/x.png)}'],
    ['protocol-relative', '.a{background:url(//evil.example/x.png)}'],
    ['a src() function', '.a{content:src("https://evil.example/x.png")}'],
  ])('neutralises a remote %s url', (_name, css) => {
    const result = neutralize(css);

    expect(result).toContain('none');
    expect(result).not.toMatch(/evil\.example|\/x\.png/);
  });

  it('keeps allowed urls', () => {
    const css =
      '.a{background:url(https://cdn.shop.example/x.png)}.b{background:url(data:image/png;base64,AAAA)}';

    expect(neutralize(css)).toBe(css);
  });

  it('keeps references to the document itself, which SVG paint, filters and masks use', () => {
    const css = '.a{fill:url(#gradient)}.b{filter:url("#blur")}.c{mask:url(\'#m\')}';

    expect(neutralize(css)).toBe(css);
  });

  it('neutralises only the disallowed url among several', () => {
    const result = neutralize(
      '.a{background:url(https://cdn.shop.example/ok.png),url(https://evil.example/bad.png)}'
    );

    expect(result).toContain('https://cdn.shop.example/ok.png');
    expect(result).not.toContain('evil.example');
  });

  it.each([
    ['url form', '@import url(https://evil.example/a.css);.a{color:red}'],
    ['quoted form', '@import "https://evil.example/a.css";.a{color:red}'],
    ['single quoted form', "@import 'https://evil.example/a.css' screen;.a{color:red}"],
  ])('removes @import in the %s and keeps the rest', (_name, css) => {
    const result = neutralize(css);

    expect(result).not.toContain('evil.example');
    expect(result).toContain('.a{color:red}');
  });

  it('removes image-set() calls entirely', () => {
    const result = neutralize('.a{background:image-set("https://evil.example/a.png" 1x)}');

    expect(result).toBe('.a{background:none}');
  });

  it('keeps font-face rules valid but without the remote source', () => {
    const result = neutralize(
      '@font-face{font-family:x;src:url(https://evil.example/f.woff2) format("woff2")}'
    );

    expect(result).not.toContain('evil.example');
    expect(result).toContain('@font-face');
  });

  describe('escape sequences hiding a fetching token', () => {
    it.each([
      ['an escaped u', '.a{background:\\75rl(https://evil.example/x.png)}'],
      ['an escaped r', '.a{background:u\\72l(https://evil.example/x.png)}'],
      ['an escaped import keyword', '@\\69mport url(https://evil.example/a.css);'],
      [
        'a hidden token beside a visible allowed one',
        '.a{background:url(data:,x)}.b{background:\\75rl(https://evil.example/x.png)}',
      ],
    ])('drops the whole string for %s', (_name, css) => {
      expect(neutralize(css)).toBe('');
    });

    it('keeps escaped selectors when there is no hidden fetching token', () => {
      const css = '.sm\\:p-4{padding:1rem}';

      expect(neutralize(css)).toBe(css);
    });
  });

  describe('comments between the tokens of a fetching rule', () => {
    it.each([
      ['after @import', '@import/*c*/"https://evil.example/a.css";.a{color:red}'],
      [
        'around an @import target',
        '@import /*c*/ "https://evil.example/a.css" /*c*/;.a{color:red}',
      ],
      ['inside url() before the target', '.a{background:url(/*c*/"https://evil.example/x.png")}'],
      ['inside url() after the target', '.a{background:url("https://evil.example/x.png"/*c*/)}'],
      ['an unterminated one after the rule', '.a{background:url(https://evil.example/x.png)}/*'],
      [
        'a pair that straddles a string',
        '.a{content:"/*"}.b{background:url(https://evil.example/x.png)}.c{content:"*/"}',
      ],
    ])('leaves no remote URL for a comment %s', (_name, css) => {
      expect(neutralize(css)).not.toContain('evil.example');
    });

    it('keeps the rest of the rules around a commented @import', () => {
      const result = neutralize('@import/*c*/"https://evil.example/a.css";.a{color:red}');

      expect(result).toContain('.a{color:red}');
    });

    it('removes comments from CSS that has no fetching token', () => {
      expect(neutralize('.a{color:red}/* note */.b{color:blue}')).toBe(
        '.a{color:red} .b{color:blue}'
      );
    });
  });

  describe('image-set() with nested parentheses', () => {
    it('removes a call that nests two levels deep', () => {
      const result = neutralize(
        '.a{background:image-set("https://evil.example/x.png" type("image/png") calc((1) * 1x))}.b{color:red}'
      );

      expect(result).toBe('.a{background:none}.b{color:red}');
    });

    it('removes every call and a prefixed one', () => {
      const result = neutralize(
        '.a{background:image-set(url(https://evil.example/a.png) 1x)}.b{background:-webkit-image-set("https://evil.example/b.png" 1x)}'
      );

      expect(result).toBe('.a{background:none}.b{background:none}');
    });

    it('ignores a parenthesis inside a string', () => {
      const result = neutralize('.a{background:image-set(")" 1x)}.b{color:red}');

      expect(result).toBe('.a{background:none}.b{color:red}');
    });

    it('drops a call that never closes along with what follows it', () => {
      expect(
        neutralize('.a{color:red}.b{background:image-set("https://evil.example/a.png" 1x')
      ).not.toContain('evil.example');
    });
  });

  describe('forms the rewrite does not recognise', () => {
    it.each([
      ['an @import with no target', '@import;.a{color:red}'],
      ['a url() with two strings', '.a{background:url("a" "https://evil.example/x.png")}'],
      ['a url() with a quote inside an unquoted target', '.a{background:url(a"b)}'],
    ])('drops the whole string for %s', (_name, css) => {
      expect(neutralize(css)).toBe('');
    });
  });
});
