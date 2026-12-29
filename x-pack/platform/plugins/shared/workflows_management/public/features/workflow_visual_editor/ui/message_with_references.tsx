/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiBadge, EuiToolTip, useEuiTheme } from '@elastic/eui';
import React from 'react';

const TEMPLATE_RE = /(\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\})/g;
const PATH_RE = /^[\w$.[\]'"-]+$/;
const MAX_LABEL_LENGTH = 18;

export type MessageSegment =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'reference' | 'logic'; readonly raw: string; readonly label: string };

const truncate = (text: string): string =>
  text.length > MAX_LABEL_LENGTH ? `${text.slice(0, MAX_LABEL_LENGTH)}…` : text;

/** `{{ steps.a.output.host | upcase }}` is short as `host`; what is not a path is cut. */
const referenceLabel = (raw: string): string => {
  const [expression] = raw.slice(2, -2).replace(/^-|-$/g, '').split('|');
  const trimmed = expression.trim();
  if (!PATH_RE.test(trimmed)) return truncate(trimmed);
  return trimmed.split('.').filter(Boolean).at(-1) ?? truncate(trimmed);
};

/** `{% if x %}` is `if`, `{% endif %}` is `end if`. */
const logicLabel = (raw: string): string => {
  const [word = ''] = raw.slice(2, -2).replace(/^-|-$/g, '').trim().split(/\s+/);
  const ending = /^end(.+)$/.exec(word);
  return ending ? `end ${ending[1]}` : word;
};

/** The message as plain text between the `{{ references }}` and `{% logic %}` it holds. */
export const splitMessage = (message: string): MessageSegment[] =>
  message
    .split(TEMPLATE_RE)
    .filter((part) => part !== '')
    .map((part): MessageSegment => {
      if (part.startsWith('{{'))
        return { kind: 'reference', raw: part, label: referenceLabel(part) };
      if (part.startsWith('{%')) return { kind: 'logic', raw: part, label: logicLabel(part) };
      return { kind: 'text', text: part };
    });

/**
 * A message as the person reads it, with each reference a short chip (its last name) and each
 * Liquid tag a small grey one; hovering a chip shows the template as it is written.
 */
export const MessageWithReferences = ({ message }: { readonly message: string }) => {
  const { euiTheme } = useEuiTheme();
  const seen = new Map<string, number>();

  return (
    <>
      {splitMessage(message).map((segment) => {
        if (segment.kind === 'text') return segment.text;
        const occurrence = seen.get(segment.raw) ?? 0;
        seen.set(segment.raw, occurrence + 1);
        return (
          <EuiToolTip
            key={`${segment.raw}-${occurrence}`}
            display="inlineBlock"
            position="top"
            content={
              <code css={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{segment.raw}</code>
            }
          >
            <EuiBadge
              tabIndex={0}
              color={segment.kind === 'logic' ? 'default' : 'hollow'}
              css={{ marginInline: euiTheme.size.xxs }}
              data-test-subj={
                segment.kind === 'logic'
                  ? 'workflowFormPreviewMessageLogic'
                  : 'workflowFormPreviewMessageReference'
              }
            >
              {segment.label}
            </EuiBadge>
          </EuiToolTip>
        );
      })}
    </>
  );
};
