/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { Renderers } from '@elastic/isomer-sdk';
import { nodeAnchor } from '@elastic/isomer-sdk';
import { classNames, isomerDistillery } from '@kbn/isomer-theme';

import { badgeHandles, oneLine, type ComponentsPackTypes } from '../../lib';
import type { DisclosureNode } from './disclosure';

const { handles } = isomerDistillery.createStyleModule(
  'componentsDisclosure',
  ({ css, tokens: { border, color, font, size } }) => ({
    root: css`
      margin: ${size.l} 0;
      padding: ${size.m};
      border: ${border.width.thin} solid ${color.border.plain};
      border-radius: ${border.radius.control};

      &:first-child {
        margin-top: 0;
      }

      &[open] > summary {
        margin-bottom: ${size.s};
      }

      &[open] > summary::after {
        transform: rotate(90deg);
      }

      & > :last-child {
        margin-bottom: 0;
      }
    `,
    summary: css`
      display: flex;
      align-items: center;
      gap: ${size.s};
      list-style: none;
      cursor: pointer;

      &::-webkit-details-marker {
        display: none;
      }

      &::after {
        content: '\\203A';
        margin-left: auto;
        color: ${color.text.subdued};
        font-size: ${font.size.l};
        transition: transform 150ms ease;
      }
    `,
    flushRoot: css`
      margin: ${size.l} 0;
      overflow: hidden;
      border: ${border.width.thin} solid ${color.border.subdued};
      border-radius: ${border.radius.panel};
      background: ${color.background.plain};

      &:first-child {
        margin-top: 0;
      }

      &:last-child {
        margin-bottom: 0;
      }

      &[open] > summary {
        border-bottom: ${border.width.thin} solid ${color.border.subdued};
      }

      &[open] > summary::before {
        transform: rotate(135deg) translate(calc(-1 * ${size.xxs}), ${size.xxs});
      }
    `,
    flushSummary: css`
      display: flex;
      box-sizing: border-box;
      min-height: ${size.xxxl};
      align-items: center;
      gap: ${size.s};
      padding: ${size.s} ${size.base};
      list-style: none;
      cursor: pointer;

      &::-webkit-details-marker {
        display: none;
      }

      &::before {
        content: '';
        box-sizing: border-box;
        flex: none;
        width: ${size.s};
        height: ${size.s};
        margin: 0 ${size.xs};
        border-top: ${border.width.thin} solid ${color.text.paragraph};
        border-right: ${border.width.thin} solid ${color.text.paragraph};
        transform: rotate(45deg) translate(calc(-1 * ${size.xxs}), ${size.xxs});
        transition: transform 150ms ease;
      }
    `,
    flushTitle: css`
      margin: 0;
      color: ${color.text.heading};
      font-size: ${font.size.s};
      font-weight: ${font.weight.bold};
      line-height: ${font.lineHeight.s};
    `,
    tag: css`
      margin-inline-start: ${size.s};
      font-size: ${font.size.xs};
    `,
    title: css`
      margin: 0;
      color: ${color.text.heading};
      font-size: ${font.size.m};
      font-weight: ${font.weight.bold};
      line-height: ${font.lineHeight.m};
    `,
    subtitle: css`
      margin: 0;
      color: ${color.text.subdued};
      font-size: ${font.size.s};
      line-height: ${font.lineHeight.s};
    `,
  })
);

/** On a `<details>`, its node's `id`, so a host that renders the composition again can keep it open or closed. */
export const DISCLOSURE_ID_ATTRIBUTE = 'data-isomer-disclosure';

// `<details>` toggles natively, so it needs no script and works under Kibana's CSP.
export const disclosureReactRenderer: Renderers<DisclosureNode, ComponentsPackTypes>['react'] = (
  node,
  { context, scope }
) => {
  const { id, title, subtitle, tag, open, flush, body } = node;
  return (
    <details
      {...nodeAnchor(context, node)}
      {...(id !== undefined && { [DISCLOSURE_ID_ATTRIBUTE]: id })}
      {...{ open }}
      className={classNames(context, flush ? handles.flushRoot : handles.root)}
    >
      <summary className={classNames(context, flush ? handles.flushSummary : handles.summary)}>
        <div>
          <h4 className={classNames(context, flush ? handles.flushTitle : handles.title)}>
            {oneLine(title)}
            {tag && (
              <span
                className={classNames(
                  context,
                  ...badgeHandles(tag.badge ?? 'neutral'),
                  handles.tag
                )}
              >
                {oneLine(tag.text)}
              </span>
            )}
          </h4>
          {subtitle && <p className={classNames(context, handles.subtitle)}>{oneLine(subtitle)}</p>}
        </div>
      </summary>
      {body.map((child, index) => (
        <React.Fragment key={index}>{scope.renderReact(child, context)}</React.Fragment>
      ))}
    </details>
  );
};
