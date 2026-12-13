/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { JS_ERROR_FINGERPRINT_VERSION } from '../../common/js_error_fingerprint';
import {
  BROWSER_NOISE_FRAMES_RULE,
  CRASH_FRAME_RULES,
  crashFrameRuleFlags,
  type CrashFrameRule,
} from '../../common/mobile/crash_fingerprint';
import { BROWSER_SDK_LANGUAGE, EVENT_EXCEPTION } from '../../common/otel_data';

const { browserStack, browserMessage } = CRASH_FRAME_RULES;
const noise = browserStack.indexOf(BROWSER_NOISE_FRAMES_RULE);
const suffix = browserStack.slice(noise + 1);

// gsub uses the same Java regexes as ES|QL REPLACE, without Painless's regex complexity limit.
const replace = (
  field: string,
  rule: CrashFrameRule,
  target = field
): estypes.IngestProcessorContainer => {
  const flags = crashFrameRuleFlags(rule);
  return {
    gsub: {
      field: `dx_work.${field}`,
      target_field: `dx_work.${target}`,
      ignore_missing: true,
      pattern: flags ? `(?${flags})${rule.pattern}` : rule.pattern,
      replacement: rule.replacement,
    },
  };
};

export const jsErrorPipeline: estypes.IngestPipeline = {
  version: JS_ERROR_FINGERPRINT_VERSION,
  description: 'Group browser exceptions in Digital Experience by normalized stack or message.',
  _meta: { managed_by: 'digital_experience' },
  processors: [
    {
      terminate: {
        if: `ctx.containsKey('dx_work') || ctx.event_name != '${EVENT_EXCEPTION}' ||
          !(ctx.resource instanceof Map) || !(ctx.resource.attributes instanceof Map) ||
          ctx.resource.attributes['telemetry.sdk.language'] != '${BROWSER_SDK_LANGUAGE}' ||
          !(ctx.attributes instanceof Map)`,
      },
    },
    {
      script: {
        source: `
          def a = ctx.attributes;
          String type = a['exception.type'] ?: '';
          String stack = a['exception.stacktrace'];
          String message = a['exception.message'];
          ctx.dx_work = ['type':type, 'stack':stack, 'message':message];
        `,
      },
    },
    ...browserStack.slice(0, noise).map((rule) => replace('stack', rule)),
    replace('stack', BROWSER_NOISE_FRAMES_RULE, 'app'),
    ...suffix.map((rule) => replace('app', rule)),
    // Only normalize the full stack again if filtering left no application frames.
    {
      script: {
        source: `if (ctx.dx_work.app != null && ctx.dx_work.app != '') ctx.dx_work.remove('stack');`,
      },
    },
    ...suffix.map((rule) => replace('stack', rule)),
    {
      script: {
        source: `
          def w = ctx.dx_work;
          w.frames = (w.app != null && w.app != '') ? w.app : w.stack;
          if (w.frames != null && w.frames != '') w.remove('message');
        `,
      },
    },
    ...browserMessage.map((rule) => replace('message', rule)),
    {
      script: {
        source: `
          def w = ctx.remove('dx_work');
          String frames = (w.frames != null && w.frames != '') ? w.frames : (w.message ?: '');
          ctx.attributes['browser.error.fingerprint'] = (w.type + '|' + frames).sha256();
          ctx.attributes['browser.error.fingerprint_version'] = ${JS_ERROR_FINGERPRINT_VERSION};
        `,
      },
    },
  ],
  on_failure: [{ remove: { field: 'dx_work', ignore_missing: true } }],
};
