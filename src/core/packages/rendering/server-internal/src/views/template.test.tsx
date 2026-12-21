/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { load } from 'cheerio';

import { Template } from './template';
import type { RenderingMetadata } from '../types';

const baseMetadata = {
  hardenPrototypes: false,
  strictCsp: false,
  uiPublicUrl: '/ui',
  bootstrapScriptUrl: '/bootstrap.js',
  locale: 'en',
  themeVersion: 'v9',
  darkMode: false,
  stylesheetPaths: [],
  injectedMetadata: { theme: { name: 'borealis' } },
  customBranding: {},
} as unknown as RenderingMetadata;

const render = (metadata: RenderingMetadata) =>
  load(renderToStaticMarkup(<Template metadata={metadata} />));

describe('Template (boot splash)', () => {
  describe('default branding', () => {
    // The ring script replaces the element with the ring, in the browser
    it('renders the element that the EUI loading ring replaces, inside .kbnLoaderWrap', () => {
      const $ = render(baseMetadata);
      const mount = $('#kbn_loading_message .kbnLoaderWrap > eui-loading-elastic-ring');

      expect(mount).toHaveLength(1);
      expect($('#kbn_loading_message .kbnLoaderWrap > img')).toHaveLength(0);
      expect($('#kbn_loading_message svg.kbnLoader')).toHaveLength(0);
    });

    it('gives the ring the translated label, which the wrapper does not repeat', () => {
      const $ = render(baseMetadata);
      const mount = $('#kbn_loading_message eui-loading-elastic-ring');

      expect(mount.attr('label')).toBe('Loading Elastic');
      const wrap = $('#kbn_loading_message .kbnLoaderWrap');
      expect(wrap.attr('role')).toBeUndefined();
      expect(wrap.attr('aria-label')).toBeUndefined();
    });

    it('does not render the bottom progress bar', () => {
      const $ = render(baseMetadata);

      expect($('#kbn_loading_message .kbnProgress')).toHaveLength(0);
    });

    it('loads the ring script after the splash markup, from the UI assets', () => {
      const html = renderToStaticMarkup(<Template metadata={baseMetadata} />);
      const $ = load(html);

      expect($('body script[src="/ui/eui/loading_elastic_ring.js"]')).toHaveLength(1);
      expect(html.indexOf('eui-loading-elastic-ring')).toBeLessThan(
        html.indexOf('/ui/eui/loading_elastic_ring.js')
      );
      // before the bootstrap script, which uses the ring
      expect(html.indexOf('/ui/eui/loading_elastic_ring.js')).toBeLessThan(
        html.indexOf('/bootstrap.js')
      );
    });
  });

  describe('custom branding', () => {
    const customMetadata = {
      ...baseMetadata,
      customBranding: { logo: 'https://example.test/custom.svg' },
    } as unknown as RenderingMetadata;

    it('renders the custom-branded <img> inside .kbnLoaderWrap', () => {
      const $ = render(customMetadata);

      expect($('#kbn_loading_message .kbnLoaderWrap > img')).toHaveLength(1);
      expect($('#kbn_loading_message .kbnLoaderWrap > svg')).toHaveLength(0);
      expect($('#kbn_loading_message eui-loading-elastic-ring')).toHaveLength(0);
    });

    it('renders the image at 40×40 and loads no ring script', () => {
      const $ = render(customMetadata);
      const img = $('#kbn_loading_message .kbnLoaderWrap > img');

      expect(img.attr('width')).toBe('40');
      expect(img.attr('height')).toBe('40');
      expect($('body script[src*="loading_elastic_ring"]')).toHaveLength(0);
    });

    it('keeps the bottom progress bar, as the image is static', () => {
      const $ = render(customMetadata);

      expect($('#kbn_loading_message .kbnLoaderWrap > .kbnProgress')).toHaveLength(1);
    });

    it('wraps the image with role="progressbar", as the wrapper is the loader here', () => {
      const wrap = render(customMetadata)('#kbn_loading_message .kbnLoaderWrap');

      expect(wrap.attr('role')).toBe('progressbar');
      expect(wrap.attr('aria-label')).toBe('Loading Elastic');
    });
  });

  it('keeps the Logo SVG on the legacy browser error screen', () => {
    const $ = render(baseMetadata);

    expect($('#kbn_legacy_browser_error svg.kbnLoader')).toHaveLength(1);
  });

  describe('splash color mode', () => {
    // Select only the inline splash <style> (the block that defines the loader
    // colors, identified by `.kbnProgress`) rather than every <style> in the
    // head, so the assertions validate the splash rules specifically.
    const getSplashCss = ($: ReturnType<typeof render>) =>
      $('head style')
        .filter((_i, el) => $(el).text().includes('.kbnProgress'))
        .text();

    it('inlines a single set of splash colors for an explicit dark mode', () => {
      const css = getSplashCss(render({ ...baseMetadata, darkMode: true }));
      expect(css).toContain('background-color: #07101F;'); // borealis dark page background
      expect(css).not.toContain('#ECF1F9'); // no light background
      expect(css).not.toContain('@media (prefers-color-scheme');
    });

    it('inlines both variants behind a media query for system mode so the splash has no flash', () => {
      const $ = render({ ...baseMetadata, darkMode: 'system' });
      const css = getSplashCss($);
      // light defaults applied at first paint, dark applied via the CSS engine (no JS, no flash)
      expect(css).toContain('background-color: #ECF1F9;'); // light default page background
      expect(css).toContain('@media (prefers-color-scheme: dark)');
      expect(css).toContain('background-color: #07101F;'); // dark override page background
      // the old JS-based system theme bootstrap must no longer be injected
      expect($('head script[src*="bootstrap_system_theme"]')).toHaveLength(0);
    });

    it('uses the theme-specific palette for a non-borealis theme in system mode', () => {
      // The old bootstrap script was hard-coded to the borealis palette regardless
      // of theme; resolving colors from `getThemeStyles(themeName)` means a
      // non-borealis theme now gets its own splash colors.
      const $ = render({
        ...baseMetadata,
        darkMode: 'system',
        injectedMetadata: { theme: { name: 'amsterdam' } },
      } as unknown as RenderingMetadata);
      const css = getSplashCss($);
      expect(css).toContain('background-color: #F8FAFD;'); // amsterdam light default
      expect(css).toContain('@media (prefers-color-scheme: dark)');
      expect(css).toContain('background-color: #141519;'); // amsterdam dark override
    });
  });
});
