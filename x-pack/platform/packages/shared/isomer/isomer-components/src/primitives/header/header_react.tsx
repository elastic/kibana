/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { StyledRenderContext } from '@elastic/isomer-sdk';
import { nodeAnchor, sanitizeNavigationHref } from '@elastic/isomer-sdk';
import { classNames, isomerDistillery } from '@kbn/isomer-theme';

import { dotHandles, IconGlyph, lineClampHandle, oneLine, TITLE_TRACKING } from '../../lib';
import { HEADING_DEPTH, type HeaderNode } from './header';

const { handles } = isomerDistillery.createStyleModule(
  'componentsHeader',
  ({ css, tokens: { border, color, font, size } }) => ({
    root: css`
      margin: ${size.l} 0 ${size.s};
      color: ${color.text.heading};
      font-weight: ${font.weight.bold};

      &:first-child {
        margin-top: 0;
      }
    `,
    marked: css`
      display: flex;
      align-items: center;
      gap: ${size.s};
      margin: ${size.l} 0;

      &:first-child {
        margin-top: 0;
      }
    `,
    markedHeading: css`
      margin: 0;
      color: ${color.text.heading};
      font-weight: ${font.weight.medium};
      letter-spacing: ${TITLE_TRACKING};
    `,
    mark: css`
      position: relative;
      display: inline-flex;
      box-sizing: border-box;
      flex: none;
      align-items: center;
      justify-content: center;
      width: calc(${size.xxl} + ${size.s});
      height: calc(${size.xxl} + ${size.s});
      border: ${border.width.thin} solid ${color.border.plain};
      border-radius: 50%;
      color: ${color.text.paragraph};
      font-size: ${size.base};
    `,
    markDot: css`
      position: absolute;
      top: ${size.xxs};
      right: ${size.xxs};
      box-shadow: 0 0 0 ${border.width.thick} ${color.background.plain};
    `,
    lead: css`
      color: ${color.text.disabled};
    `,
    level1: css`
      font-size: ${font.size.xl};
      line-height: ${font.lineHeight.xl};
    `,
    level2: css`
      font-size: ${font.size.l};
      line-height: ${font.lineHeight.l};
    `,
    level3: css`
      font-size: ${font.size.m};
      line-height: ${font.lineHeight.m};
    `,
    level4: css`
      font-size: ${font.size.s};
      line-height: ${font.lineHeight.s};
    `,
    anchor: css`
      color: inherit;
      text-decoration: none;

      &:hover,
      &:focus-visible {
        text-decoration: underline;
      }
    `,
  })
);

export const headerReactRenderer = (
  node: HeaderNode,
  { context }: { context: StyledRenderContext }
) => {
  const { icon, lead, level = 1, lines, url } = node;
  const Heading = `h${HEADING_DEPTH[level]}` as const;
  const href = url && sanitizeNavigationHref(url);
  const text = oneLine(node.text);
  const heading = (
    <Heading
      {...(icon ? {} : nodeAnchor(context, node))}
      className={classNames(
        context,
        icon ? handles.markedHeading : handles.root,
        handles[`level${level}`],
        lineClampHandle(lines)
      )}
    >
      {lead && <span className={classNames(context, handles.lead)}>{oneLine(lead)} </span>}
      {href ? (
        <a href={href} className={classNames(context, handles.anchor)}>
          {text}
        </a>
      ) : (
        text
      )}
    </Heading>
  );
  return icon ? (
    <div {...nodeAnchor(context, node)} className={classNames(context, handles.marked)}>
      <span className={classNames(context, handles.mark)}>
        <IconGlyph icon={icon.name} />
        {icon.dot && (
          <span className={classNames(context, ...dotHandles(icon.dot), handles.markDot)} />
        )}
      </span>
      {heading}
    </div>
  ) : (
    heading
  );
};
