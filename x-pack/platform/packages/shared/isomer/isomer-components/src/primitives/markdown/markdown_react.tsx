/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { StyledRenderContext } from '@elastic/isomer-sdk';
import { nodeAnchor } from '@elastic/isomer-sdk';
import { md } from '@elastic/isomer-sdk/markdown';
import { type MarkdownContentElement, renderMarkdownContent } from '@elastic/isomer-sdk/react';
import { classNames, isomerDistillery } from '@kbn/isomer-theme';

import type { MarkdownNode } from './markdown';

// Matches `EuiMarkdownFormat` at text size `m`:
//
// - `EuiText` for type and lists,
// - `EuiLink` for links,
// - `EuiCode` and
// - `EuiCodeBlock` (`fontSize="m"`, `paddingSize="s"`) for code, and
// - the format's table and rule borders.
//
// - Inline code uses `text.assistance` and `background.subdued`, the closest tokens to EUI's code colors.
// - Heading tracking is Borealis `font.title.letterSpacing`.
const { handles } = isomerDistillery.createStyleModule(
  'componentsMarkdown',
  ({ css, tokens: { border, color, font, size } }) => ({
    root: css`
      color: ${color.text.paragraph};
      font-size: ${font.size.m};
      font-weight: ${font.weight.regular};
      line-height: ${font.lineHeight.m};
      overflow-wrap: break-word;

      & > :last-child {
        margin-bottom: 0;
      }
    `,
    paragraph: css`
      margin: 0 0 ${font.lineHeight.m};
    `,
    heading: css`
      margin: 0;
      color: inherit;
      font-weight: ${font.weight.bold};
      letter-spacing: -0.2px;

      &:not(:last-child) {
        margin-bottom: ${size.m};
      }
    `,
    headingSpaced: css`
      &:not(:first-child) {
        margin-top: ${size.l};
      }
    `,
    heading1: css`
      font-size: ${font.size.xxl};
      line-height: ${font.lineHeight.xxl};
    `,
    heading2: css`
      font-size: ${font.size.xl};
      line-height: ${font.lineHeight.xl};
    `,
    heading3: css`
      font-size: ${font.size.l};
      line-height: ${font.lineHeight.l};
    `,
    heading4: css`
      font-size: ${font.size.m};
      line-height: ${font.lineHeight.m};
    `,
    heading5: css`
      font-size: ${font.size.s};
      line-height: ${font.lineHeight.s};
    `,
    heading6: css`
      font-size: ${font.size.xs};
      line-height: ${font.lineHeight.xs};
    `,
    // Each margin side is set by one handle, so the result never depends on rule order.
    list: css`
      margin-top: 0;
      margin-right: 0;
      margin-left: ${font.lineHeight.m};
      padding: 0;
    `,
    listTopLevel: css`
      margin-bottom: ${font.lineHeight.m};
    `,
    listNested: css`
      margin-bottom: 0;
    `,
    unorderedList: css`
      list-style-type: disc;
    `,
    orderedList: css`
      list-style-type: decimal;
    `,
    orderedListNested: css`
      list-style-type: lower-roman;
    `,
    orderedListDeep: css`
      list-style-type: lower-alpha;
    `,
    link: css`
      color: ${color.text.paragraph};
      font-weight: ${font.weight.medium};
      text-decoration: underline dotted;
      text-decoration-thickness: ${border.width.thin};
      text-decoration-thickness: from-font;

      &:hover,
      &:focus {
        color: ${color.text.primary};
        text-decoration: underline solid;
      }
    `,
    // The SDK classes a footnote reference's `sup`, not the link inside it.
    footnoteReference: css`
      & > a {
        color: ${color.text.paragraph};
        font-weight: ${font.weight.medium};
        text-decoration: underline dotted;
        text-decoration-thickness: ${border.width.thin};
        text-decoration-thickness: from-font;
      }

      & > a:hover,
      & > a:focus {
        color: ${color.text.primary};
        text-decoration: underline solid;
      }
    `,
    image: css`
      max-inline-size: 100%;
    `,
    blockquote: css`
      margin: 0 0 ${font.size.m};
      padding: 0 ${font.size.m};
      border-left: calc(${font.size.m} / 4) solid ${color.border.plain};
    `,
    thematicBreak: css`
      height: ${border.width.thin};
      margin: ${size.base} 0;
      border: 0;
      background-color: ${color.border.plain};
      color: ${color.border.plain};
    `,
    table: css`
      display: block;
      width: 100%;
      margin: 0 0 ${font.size.m};
      overflow: auto;
      border-spacing: 0;
      border-collapse: collapse;
      border-left: ${border.width.thin} solid ${color.border.plain};
    `,
    tableRow: css`
      border-top: ${border.width.thin} solid ${color.border.plain};
    `,
    tableCell: css`
      padding: calc(${font.size.m} / 4) calc(${font.size.m} / 2);
      border-top: ${border.width.thin} solid ${color.border.plain};
      border-bottom: ${border.width.thin} solid ${color.border.plain};

      &:last-child {
        border-right: ${border.width.thin} solid ${color.border.plain};
      }
    `,
    inlineCode: css`
      padding: 0.2em 0.5em;
      border-radius: ${border.radius.inline};
      background: ${color.background.subdued};
      color: ${color.text.assistance};
      font-family: ${font.family.code};
      font-size: 0.9em;
      font-weight: ${font.weight.bold};
    `,
    // The SDK classes the `pre`, not the `code` inside it, so the block styles that child itself.
    codeBlock: css`
      margin: 0 0 ${font.size.m};
      padding: ${size.s};
      overflow: auto;
      border-radius: ${border.radius.control};
      background: ${color.background.subdued};
      color: ${color.text.paragraph};
      font-family: ${font.family.code};
      font-size: ${font.size.s};
      line-height: ${font.lineHeight.s};
      white-space: pre-wrap;

      & > code {
        display: block;
        font: inherit;
      }
    `,
  })
);

const HEADINGS = [
  handles.heading1,
  handles.heading2,
  handles.heading3,
  handles.heading4,
  handles.heading5,
  handles.heading6,
] as const;

type MarkdownHandle = (typeof handles)[keyof typeof handles];

const orderedListStyle = (depth: number): MarkdownHandle => {
  if (depth === 1) {
    return handles.orderedList;
  }
  return depth === 2 ? handles.orderedListNested : handles.orderedListDeep;
};

/** The handles for one element `renderMarkdownContent` emits, matching `EuiMarkdownFormat`. */
const elementHandles = (element: MarkdownContentElement): readonly MarkdownHandle[] => {
  switch (element.type) {
    case 'paragraph':
      return [handles.paragraph];
    case 'heading':
      return [
        handles.heading,
        ...(element.depth > 1 ? [handles.headingSpaced] : []),
        HEADINGS[element.depth - 1],
      ];
    case 'list':
      return [
        handles.list,
        element.depth === 1 ? handles.listTopLevel : handles.listNested,
        element.ordered ? orderedListStyle(element.depth) : handles.unorderedList,
      ];
    case 'link':
    case 'footnoteBackReference':
      return [handles.link];
    case 'footnoteReference':
      return [handles.footnoteReference];
    case 'image':
      return [handles.image];
    case 'blockquote':
      return [handles.blockquote];
    case 'thematicBreak':
      return [handles.thematicBreak];
    case 'table':
      return [handles.table];
    case 'tableRow':
      return [handles.tableRow];
    case 'tableCell':
      return [handles.tableCell];
    case 'inlineCode':
      return [handles.inlineCode];
    case 'code':
      return [handles.codeBlock];
    default:
      return [];
  }
};

export const markdownReactRenderer = (
  node: MarkdownNode,
  { context }: { context: StyledRenderContext }
) => (
  <div {...nodeAnchor(context, node)} className={classNames(context, handles.root)}>
    {renderMarkdownContent(md.authored(node.text), {
      className: (element) => classNames(context, ...elementHandles(element)),
    })}
  </div>
);
