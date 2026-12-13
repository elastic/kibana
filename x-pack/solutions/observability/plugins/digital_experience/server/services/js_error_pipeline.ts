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
const MAX_STACK_LENGTH = 4096;
const MAX_MESSAGE_LENGTH = 1024;

// gsub uses the same Java regexes as ES|QL REPLACE.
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
    // Skip large inputs before any gsub. Hashing a prefix would split groups across ingest and ES|QL.
    {
      script: {
        source: `
          def a = ctx.attributes;
          String type = a['exception.type'] ?: '';
          String stack = a['exception.stacktrace'];
          String message = a['exception.message'];
          if ((stack != null && stack.length() > ${MAX_STACK_LENGTH}) ||
              (message != null && message.length() > ${MAX_MESSAGE_LENGTH})) return;
          ctx.dx_work = ['type':type, 'stack':stack, 'message':message];
        `,
      },
    },
    { terminate: { if: 'ctx.dx_work == null' } },
    replace('stack', browserStack[0]),
    // ES|QL decides whether to use the message before removing positions and noise.
    {
      script: {
        source: `if (ctx.dx_work.stack != null && ctx.dx_work.stack != '') ctx.dx_work.remove('message');`,
      },
    },
    ...browserStack.slice(1, noise).map((rule) => replace('stack', rule)),
    replace('stack', BROWSER_NOISE_FRAMES_RULE, 'app'),
    ...suffix.map((rule) => replace('app', rule)),
    // Only normalize the full stack again if filtering left no application frames.
    {
      script: {
        source: `if (ctx.dx_work.app != null && ctx.dx_work.app != '') ctx.dx_work.remove('stack');`,
      },
    },
    ...suffix.map((rule) => replace('stack', rule)),
    ...browserMessage.map((rule) => replace('message', rule)),
    {
      script: {
        source: `
          def w = ctx.remove('dx_work');
          String frames = (w.app != null && w.app != '') ? w.app : (w.stack ?: '');
          if (frames == '') frames = w.message ?: '';
          ctx.attributes['browser.error.fingerprint'] = (w.type + '|' + frames).sha256();
          ctx.attributes['browser.error.fingerprint_version'] = ${JS_ERROR_FINGERPRINT_VERSION};
        `,
      },
    },
  ],
  on_failure: [{ remove: { field: 'dx_work', ignore_missing: true } }],
};
