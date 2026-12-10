/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EuiButtonEmpty, EuiText, useEuiTheme, useGeneratedHtmlId } from '@elastic/eui';
import { css } from '@emotion/react';
import { findPhraseRanges, type TextRange } from '../activity/rule_phrases';
import type { RulePhrases } from '../hooks/use_rule_phrases';
import { AI_AGENT_TEST_IDS } from './test_ids';
import { getPromptExcerpt } from './prompt_excerpt';
import * as t from './conversation_translations';

const SHOWN_LINES = 4;

const Marked = ({ text, ranges }: { text: string; ranges: readonly TextRange[] }) => {
  const { euiTheme } = useEuiTheme();
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  ranges.forEach(({ start, end }) => {
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(
      <mark
        key={start}
        data-test-subj={AI_AGENT_TEST_IDS.promptMatch}
        css={css`
          background: ${euiTheme.colors.backgroundLightDanger};
          color: ${euiTheme.colors.textDanger};
          font-weight: ${euiTheme.font.weight.semiBold};
          border-radius: ${euiTheme.border.radius.small};
          padding: 0 2px;
        `}
      >
        {text.slice(start, end)}
      </mark>
    );
    cursor = end;
  });
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
};

/**
 * A prompt, in its tinted block. It shows at most four lines, with a way to show the rest. A phrase the rules matched is
 * marked, and if the cut would hide it the lines around it show instead.
 */
export const PromptBlock = ({
  text,
  rules,
}: {
  /** Absent where the prompt was recorded without its text. */
  text?: string;
  rules: readonly RulePhrases[];
}) => {
  const { euiTheme } = useEuiTheme();
  const [expanded, setExpanded] = useState(false);
  const [aroundMatch, setAroundMatch] = useState(false);
  const [clamped, setClamped] = useState(false);
  const id = useGeneratedHtmlId({ prefix: 'aiConversationPrompt' });
  const box = useRef<HTMLDivElement>(null);
  const ranges = useMemo(
    () =>
      text
        ? findPhraseRanges(
            text,
            rules.flatMap(({ phrases }) => phrases)
          )
        : [],
    [text, rules]
  );
  const excerpt = useMemo(
    () => (text ? getPromptExcerpt(text, ranges, aroundMatch) : undefined),
    [text, ranges, aroundMatch]
  );
  // The layout decides whether four lines hide anything, and whether the first matched phrase is among them.
  useLayoutEffect(() => {
    const element = box.current;
    if (!element || expanded) return;
    const measure = () => {
      setClamped(element.scrollHeight > element.clientHeight + 1);
      const mark = element.querySelector('mark');
      if (!aroundMatch && mark && mark.offsetTop + mark.offsetHeight > element.clientHeight + 1) {
        setAroundMatch(true);
      }
    };
    measure();
    // A narrower flyout wraps the text into more lines than four.
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [expanded, aroundMatch, excerpt]);
  const block = {
    background: euiTheme.colors.backgroundLightPrimary,
    borderInlineStart: `3px solid ${euiTheme.colors.primary}`,
    borderRadius: `0 ${euiTheme.border.radius.medium} ${euiTheme.border.radius.medium} 0`,
    padding: `${euiTheme.size.s} ${euiTheme.size.m}`,
    marginBlockStart: euiTheme.size.xs,
  };
  if (!text || !excerpt) {
    return (
      <EuiText size="s" css={block} data-test-subj="aiConversationPrompt">
        <em>{t.PROMPT_NOT_LOGGED}</em>
      </EuiText>
    );
  }
  const canExpand = excerpt.cutBefore || excerpt.cutAfter || clamped;
  return (
    <div data-test-subj="aiConversationPrompt">
      <EuiText size="s" css={block}>
        <div
          ref={box}
          id={id}
          css={
            expanded
              ? { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }
              : {
                  position: 'relative',
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere',
                  display: '-webkit-box',
                  WebkitBoxOrient: 'vertical',
                  WebkitLineClamp: SHOWN_LINES,
                  overflow: 'hidden',
                }
          }
        >
          {expanded ? (
            <Marked text={text} ranges={ranges} />
          ) : (
            <>
              {excerpt.cutBefore && '… '}
              <Marked text={excerpt.text} ranges={excerpt.ranges} />
              {excerpt.cutAfter && ' …'}
            </>
          )}
        </div>
      </EuiText>
      {canExpand && (
        <EuiButtonEmpty
          size="xs"
          flush="left"
          data-no-toggle
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded((shown) => !shown)}
          data-test-subj="aiConversationPromptMore"
        >
          {expanded ? t.HIDE_FULL_PROMPT : t.SHOW_FULL_PROMPT}
        </EuiButtonEmpty>
      )}
    </div>
  );
};
