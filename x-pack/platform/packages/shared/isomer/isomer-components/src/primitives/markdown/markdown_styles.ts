/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StyleHandle } from '@elastic/distillate';
import type { MarkdownContentElement } from '@elastic/isomer-sdk/react';
import { isomerDistillery } from '@kbn/isomer-theme';

// Matches `EuiMarkdownFormat` at text size `m`, one style module per part of it:
//
// - `EuiText` for type and lists,
// - `EuiLink` for links,
// - `EuiCode` and
// - `EuiCodeBlock` (`fontSize="m"`, `paddingSize="s"`) for code, and
// - the format's table and rule borders.
//
// - Inline code uses `text.assistance` and `background.subdued`, the closest tokens to EUI's code colors.
// - Heading tracking is Borealis `font.title.letterSpacing`.
//
// Token values follow EUI's theme: `@kbn/isomer-theme` generates them from it, and its test fails
// when an EUI upgrade changes them. Which token each element takes is copied by hand from EUI's
// `markdown_format.styles` and `text.styles`, so nothing checks it; recheck them when EUI restyles
// `EuiMarkdownFormat`.
//
// Distillate emits a module's rules sorted by name, not in declaration order, so no two handles
// an element can carry set the same property at the same specificity.

const block = isomerDistillery.createStyleModule(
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
  })
).handles;

const heading = isomerDistillery.createStyleModule(
  'componentsMarkdownHeading',
  ({ css, tokens: { font, size } }) => ({
    base: css`
      margin: 0;
      color: inherit;
      font-weight: ${font.weight.bold};
      letter-spacing: -0.2px;

      &:not(:last-child) {
        margin-bottom: ${size.m};
      }
    `,
    // Levels 2 to 6 take space above when they follow other content.
    spaced: css`
      &:not(:first-child) {
        margin-top: ${size.l};
      }
    `,
    level1: css`
      font-size: ${font.size.xxl};
      line-height: ${font.lineHeight.xxl};
    `,
    level2: css`
      font-size: ${font.size.xl};
      line-height: ${font.lineHeight.xl};
    `,
    level3: css`
      font-size: ${font.size.l};
      line-height: ${font.lineHeight.l};
    `,
    level4: css`
      font-size: ${font.size.m};
      line-height: ${font.lineHeight.m};
    `,
    level5: css`
      font-size: ${font.size.s};
      line-height: ${font.lineHeight.s};
    `,
    level6: css`
      font-size: ${font.size.xs};
      line-height: ${font.lineHeight.xs};
    `,
  })
).handles;

const list = isomerDistillery.createStyleModule(
  'componentsMarkdownList',
  ({ css, tokens: { font } }) => ({
    base: css`
      margin-top: 0;
      margin-right: 0;
      margin-left: ${font.lineHeight.m};
      padding: 0;
    `,
    topLevel: css`
      margin-bottom: ${font.lineHeight.m};
    `,
    nested: css`
      margin-bottom: 0;
    `,
    unordered: css`
      list-style-type: disc;
    `,
    ordered: css`
      list-style-type: decimal;
    `,
    orderedNested: css`
      list-style-type: lower-roman;
    `,
    orderedDeep: css`
      list-style-type: lower-alpha;
    `,
  })
).handles;

const link = isomerDistillery.createStyleModule(
  'componentsMarkdownLink',
  ({ css, tokens: { border, color, font } }) => ({
    base: css`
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
  })
).handles;

const table = isomerDistillery.createStyleModule(
  'componentsMarkdownTable',
  ({ css, tokens: { border, color, font } }) => ({
    base: css`
      display: block;
      width: 100%;
      margin: 0 0 ${font.size.m};
      overflow: auto;
      border-spacing: 0;
      border-collapse: collapse;
      border-left: ${border.width.thin} solid ${color.border.plain};
    `,
    row: css`
      border-top: ${border.width.thin} solid ${color.border.plain};
    `,
    cell: css`
      padding: calc(${font.size.m} / 4) calc(${font.size.m} / 2);
      border-top: ${border.width.thin} solid ${color.border.plain};
      border-bottom: ${border.width.thin} solid ${color.border.plain};

      &:last-child {
        border-right: ${border.width.thin} solid ${color.border.plain};
      }
    `,
  })
).handles;

const code = isomerDistillery.createStyleModule(
  'componentsMarkdownCode',
  ({ css, tokens: { border, color, font, size } }) => ({
    inline: css`
      padding: 0.2em 0.5em;
      border-radius: ${border.radius.inline};
      background: ${color.background.subdued};
      color: ${color.text.assistance};
      font-family: ${font.family.code};
      font-size: 0.9em;
      font-weight: ${font.weight.bold};
    `,
    // The SDK classes the `pre`, not the `code` inside it, so the block styles that child itself.
    block: css`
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
).handles;

/** The handle on the `div` the Markdown content renders in. */
export const markdownRoot = block.root;

type ElementType = MarkdownContentElement['type'];
type ElementOf<TType extends ElementType> = Extract<MarkdownContentElement, { type: TType }>;

const HEADING_LEVELS = [
  heading.level1,
  heading.level2,
  heading.level3,
  heading.level4,
  heading.level5,
  heading.level6,
] as const;

const headingHandles = ({ depth }: ElementOf<'heading'>): readonly StyleHandle[] =>
  depth === 1
    ? [heading.base, HEADING_LEVELS[0]]
    : [heading.base, heading.spaced, HEADING_LEVELS[depth - 1]];

// Ordered lists step from decimal to lower-roman to lower-alpha as they nest; bullets stay discs.
const ORDERED_BY_DEPTH = [list.ordered, list.orderedNested, list.orderedDeep] as const;

const listHandles = ({ ordered, depth }: ElementOf<'list'>): readonly StyleHandle[] => [
  list.base,
  depth === 1 ? list.topLevel : list.nested,
  ordered ? ORDERED_BY_DEPTH[Math.min(depth, ORDERED_BY_DEPTH.length) - 1] : list.unordered,
];

// Elements styled the same at every depth. Elements without an entry, such as `strong`, take
// no class.
const STATIC_HANDLES: Partial<Record<ElementType, readonly StyleHandle[]>> = {
  paragraph: [block.paragraph],
  image: [block.image],
  blockquote: [block.blockquote],
  thematicBreak: [block.thematicBreak],
  link: [link.base],
  footnoteBackReference: [link.base],
  footnoteReference: [link.footnoteReference],
  table: [table.base],
  tableRow: [table.row],
  tableCell: [table.cell],
  inlineCode: [code.inline],
  code: [code.block],
};

/** The handles for one element `renderMarkdownContent` emits. */
export const markdownElementHandles = (element: MarkdownContentElement): readonly StyleHandle[] => {
  switch (element.type) {
    case 'heading':
      return headingHandles(element);
    case 'list':
      return listHandles(element);
    default:
      return STATIC_HANDLES[element.type] ?? [];
  }
};
