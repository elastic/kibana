/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { CspConfig } from './csp_config';
import type { CspConfigType } from './config';
import { cspConfig } from './config';

// CSP rules aren't strictly additive, so any change can potentially expand or
// restrict the policy in a way we consider a breaking change. For that reason,
// we test the default rules exactly so any change to those rules gets flagged
// for manual review. In other words, this test is intentionally fragile to draw
// extra attention if defaults are modified in any way.
//
// A test failure here does not necessarily mean this change cannot be made,
// but any change here should undergo sufficient scrutiny by the Kibana
// security team.
//
// The tests use inline snapshots to make it as easy as possible to identify
// the nature of a change in defaults during a PR review.

describe('CspConfig', () => {
  let defaultConfig: CspConfigType;

  beforeEach(() => {
    defaultConfig = cspConfig.schema.validate({});
  });

  test('DEFAULT', () => {
    expect(CspConfig.DEFAULT).toMatchInlineSnapshot(`
      CspConfig {
        "disableEmbedding": false,
        "disableUnsafeEval": true,
        "header": "script-src 'report-sample' 'self'; worker-src 'report-sample' 'self' blob:; style-src 'report-sample' 'self' 'unsafe-inline'; object-src 'report-sample' 'none'; form-action 'report-sample' 'self'; frame-src 'report-sample' 'self' kibana.estccdn.com play.vidyard.com videos.elastic.co ela.st; font-src 'self' data:; img-src 'self' data: blob: https: http:; media-src 'self' blob: kibana.estccdn.com",
        "reportOnlyHeader": "default-src 'report-sample' 'none'; font-src 'report-sample' 'self' data:; img-src 'report-sample' 'self' data: tiles.maps.elastic.co blob: https: http:; connect-src 'report-sample' 'self' telemetry.elastic.co telemetry-staging.elastic.co feeds.elastic.co tiles.maps.elastic.co vector.maps.elastic.co; script-src 'report-sample' 'self'; worker-src 'report-sample' 'self' blob:; style-src 'report-sample' 'self' 'unsafe-inline'; object-src 'report-sample' 'none'; frame-src 'report-sample' 'self' kibana.estccdn.com play.vidyard.com videos.elastic.co ela.st; media-src 'self' blob: kibana.estccdn.com",
        "strict": true,
        "warnLegacyBrowsers": true,
      }
    `);
  });

  test('defaults from config', () => {
    expect(new CspConfig(defaultConfig)).toEqual(CspConfig.DEFAULT);
  });

  describe('partial config', () => {
    test('allows "strict" to be set', () => {
      const config = new CspConfig({ ...defaultConfig, strict: false });
      expect(config.strict).toEqual(false);
      expect(config.strict).not.toEqual(CspConfig.DEFAULT.strict);
    });

    test('allows "warnLegacyBrowsers" to be set', () => {
      const warnLegacyBrowsers = false;
      const config = new CspConfig({ ...defaultConfig, warnLegacyBrowsers });
      expect(config.warnLegacyBrowsers).toEqual(warnLegacyBrowsers);
      expect(config.warnLegacyBrowsers).not.toEqual(CspConfig.DEFAULT.warnLegacyBrowsers);
    });

    test('allows "worker_src" to be set and changes header from defaults', () => {
      const config = new CspConfig({
        ...defaultConfig,
        worker_src: ['foo', 'bar'],
      });
      expect(config.header).toEqual(
        `script-src 'report-sample' 'self'; worker-src 'report-sample' 'self' blob: foo bar; style-src 'report-sample' 'self' 'unsafe-inline'; object-src 'report-sample' 'none'; form-action 'report-sample' 'self'; frame-src 'report-sample' 'self' kibana.estccdn.com play.vidyard.com videos.elastic.co ela.st; font-src 'self' data:; img-src 'self' data: blob: https: http:; media-src 'self' blob: kibana.estccdn.com`
      );
    });

    test('allows "style_src" to be set and changes header', () => {
      const config = new CspConfig({
        ...defaultConfig,
        style_src: ['foo', 'bar'],
      });

      expect(config.header).toEqual(
        `script-src 'report-sample' 'self'; worker-src 'report-sample' 'self' blob:; style-src 'report-sample' 'self' 'unsafe-inline' foo bar; object-src 'report-sample' 'none'; form-action 'report-sample' 'self'; frame-src 'report-sample' 'self' kibana.estccdn.com play.vidyard.com videos.elastic.co ela.st; font-src 'self' data:; img-src 'self' data: blob: https: http:; media-src 'self' blob: kibana.estccdn.com`
      );
    });

    test('allows "script_src" to be set and changes header', () => {
      const config = new CspConfig({
        ...defaultConfig,
        script_src: ['foo', 'bar'],
      });

      expect(config.header).toEqual(
        `script-src 'report-sample' 'self' foo bar; worker-src 'report-sample' 'self' blob:; style-src 'report-sample' 'self' 'unsafe-inline'; object-src 'report-sample' 'none'; form-action 'report-sample' 'self'; frame-src 'report-sample' 'self' kibana.estccdn.com play.vidyard.com videos.elastic.co ela.st; font-src 'self' data:; img-src 'self' data: blob: https: http:; media-src 'self' blob: kibana.estccdn.com`
      );
    });

    test('allows all directives to be set and changes header', () => {
      const config = new CspConfig({
        ...defaultConfig,
        script_src: ['script', 'foo'],
        worker_src: ['worker', 'bar'],
        style_src: ['style', 'dolly'],
        object_src: ['object', 'obj'],
      });
      expect(config.header).toEqual(
        `script-src 'report-sample' 'self' script foo; worker-src 'report-sample' 'self' blob: worker bar; style-src 'report-sample' 'self' 'unsafe-inline' style dolly; object-src 'report-sample' object obj; form-action 'report-sample' 'self'; frame-src 'report-sample' 'self' kibana.estccdn.com play.vidyard.com videos.elastic.co ela.st; font-src 'self' data:; img-src 'self' data: blob: https: http:; media-src 'self' blob: kibana.estccdn.com`
      );
    });

    test('appends config directives to defaults', () => {
      const config = new CspConfig({
        ...defaultConfig,
        script_src: ['script'],
        worker_src: ['worker'],
        style_src: ['style'],
      });
      expect(config.header).toEqual(
        `script-src 'report-sample' 'self' script; worker-src 'report-sample' 'self' blob: worker; style-src 'report-sample' 'self' 'unsafe-inline' style; object-src 'report-sample' 'none'; form-action 'report-sample' 'self'; frame-src 'report-sample' 'self' kibana.estccdn.com play.vidyard.com videos.elastic.co ela.st; font-src 'self' data:; img-src 'self' data: blob: https: http:; media-src 'self' blob: kibana.estccdn.com`
      );
    });

    describe('disableUnsafeEval', () => {
      test('when "disableUnsafeEval" is set to `true`, the `unsafe-eval` CSP should not be set', () => {
        const config = new CspConfig({
          ...defaultConfig,
          disableUnsafeEval: true,
          script_src: ['foo', 'bar'],
        });

        expect(config.header).toEqual(
          `script-src 'report-sample' 'self' foo bar; worker-src 'report-sample' 'self' blob:; style-src 'report-sample' 'self' 'unsafe-inline'; object-src 'report-sample' 'none'; form-action 'report-sample' 'self'; frame-src 'report-sample' 'self' kibana.estccdn.com play.vidyard.com videos.elastic.co ela.st; font-src 'self' data:; img-src 'self' data: blob: https: http:; media-src 'self' blob: kibana.estccdn.com`
        );
      });

      test('when "disableUnsafeEval" is set to `false`, the `unsafe-eval` CSP should be set', () => {
        const config = new CspConfig({
          ...defaultConfig,
          disableUnsafeEval: false,
          script_src: ['foo', 'bar'],
        });

        expect(config.header).toEqual(
          `script-src 'report-sample' 'self' 'unsafe-eval' foo bar; worker-src 'report-sample' 'self' blob:; style-src 'report-sample' 'self' 'unsafe-inline'; object-src 'report-sample' 'none'; form-action 'report-sample' 'self'; frame-src 'report-sample' 'self' kibana.estccdn.com play.vidyard.com videos.elastic.co ela.st; font-src 'self' data:; img-src 'self' data: blob: https: http:; media-src 'self' blob: kibana.estccdn.com`
        );
      });

      test('when "disableUnsafeEval" is not set, the `unsafe-eval` CSP should not be set', () => {
        const config = new CspConfig({
          ...defaultConfig,
          script_src: ['foo', 'bar'],
        });

        expect(config.header).toEqual(
          `script-src 'report-sample' 'self' foo bar; worker-src 'report-sample' 'self' blob:; style-src 'report-sample' 'self' 'unsafe-inline'; object-src 'report-sample' 'none'; form-action 'report-sample' 'self'; frame-src 'report-sample' 'self' kibana.estccdn.com play.vidyard.com videos.elastic.co ela.st; font-src 'self' data:; img-src 'self' data: blob: https: http:; media-src 'self' blob: kibana.estccdn.com`
        );
      });
    });

    describe('allows "disableEmbedding" to be set', () => {
      const disableEmbedding = true;

      test('and changes rules and header', () => {
        const config = new CspConfig({ ...defaultConfig, disableEmbedding });
        expect(config.disableEmbedding).toEqual(disableEmbedding);
        expect(config.disableEmbedding).not.toEqual(CspConfig.DEFAULT.disableEmbedding);
        expect(config.header).toMatchInlineSnapshot(
          `"script-src 'report-sample' 'self'; worker-src 'report-sample' 'self' blob:; style-src 'report-sample' 'self' 'unsafe-inline'; object-src 'report-sample' 'none'; form-action 'report-sample' 'self'; frame-src 'report-sample' 'self' kibana.estccdn.com play.vidyard.com videos.elastic.co ela.st; font-src 'self' data:; img-src 'self' data: blob: https: http:; media-src 'self' blob: kibana.estccdn.com; frame-ancestors 'self'"`
        );
      });

      test('and overrides `frame-ancestors` if set', () => {
        const config = new CspConfig({
          ...defaultConfig,
          disableEmbedding: true,
          frame_ancestors: ['foo.com'],
        });
        expect(config.disableEmbedding).toEqual(disableEmbedding);
        expect(config.disableEmbedding).not.toEqual(CspConfig.DEFAULT.disableEmbedding);
        expect(config.header).toMatchInlineSnapshot(
          `"script-src 'report-sample' 'self'; worker-src 'report-sample' 'self' blob:; style-src 'report-sample' 'self' 'unsafe-inline'; object-src 'report-sample' 'none'; form-action 'report-sample' 'self'; frame-src 'report-sample' 'self' kibana.estccdn.com play.vidyard.com videos.elastic.co ela.st; font-src 'self' data:; img-src 'self' data: blob: https: http:; media-src 'self' blob: kibana.estccdn.com; frame-ancestors 'self'"`
        );
      });
    });
  });

  describe('with additional config', () => {
    test(`adds, for example, CDN host name to directives along with 'self'`, () => {
      const config = new CspConfig(defaultConfig, { default_src: ['foo.bar'] });
      expect(config.header).toEqual(
        "script-src 'report-sample' 'self'; worker-src 'report-sample' 'self' blob:; style-src 'report-sample' 'self' 'unsafe-inline'; object-src 'report-sample' 'none'; form-action 'report-sample' 'self'; frame-src 'report-sample' 'self' kibana.estccdn.com play.vidyard.com videos.elastic.co ela.st; default-src 'self' foo.bar; font-src 'self' data:; img-src 'self' data: blob: https: http:; media-src 'self' blob: kibana.estccdn.com"
      );
    });

    test('Empty additional config does not affect existing config', () => {
      const config = new CspConfig(defaultConfig, {/* empty */});
      expect(config.header).toEqual(
        "script-src 'report-sample' 'self'; worker-src 'report-sample' 'self' blob:; style-src 'report-sample' 'self' 'unsafe-inline'; object-src 'report-sample' 'none'; form-action 'report-sample' 'self'; frame-src 'report-sample' 'self' kibana.estccdn.com play.vidyard.com videos.elastic.co ela.st; font-src 'self' data:; img-src 'self' data: blob: https: http:; media-src 'self' blob: kibana.estccdn.com"
      );
    });
    test('Passing an empty array in additional config does not affect existing config', () => {
      const config = new CspConfig(defaultConfig, {
        default_src: [],
        worker_src: ['foo.bar'],
      });
      expect(config.header).toEqual(
        "script-src 'report-sample' 'self'; worker-src 'report-sample' 'self' blob: foo.bar; style-src 'report-sample' 'self' 'unsafe-inline'; object-src 'report-sample' 'none'; form-action 'report-sample' 'self'; frame-src 'report-sample' 'self' kibana.estccdn.com play.vidyard.com videos.elastic.co ela.st; font-src 'self' data:; img-src 'self' data: blob: https: http:; media-src 'self' blob: kibana.estccdn.com"
      );
    });
  });
});
