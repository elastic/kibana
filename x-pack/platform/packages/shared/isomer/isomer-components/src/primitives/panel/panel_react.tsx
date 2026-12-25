/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { Renderers } from '@elastic/isomer-sdk';
import { layoutWidthOf, nodeAnchor, withLayoutWidth } from '@elastic/isomer-sdk';
import { classNames, isomerDistillery } from '@kbn/isomer-theme';

import { oneLine, type ComponentsPackTypes, type ComponentsRenderContext } from '../../lib';
import type { PanelNode } from './panel';

// Borealis `size.m` padding and `border.width.thin`, in pixels so the body's layout width can subtract them.
const CHROME = 2 * (12 + 1);

const { handles } = isomerDistillery.createStyleModule(
  'componentsPanel',
  ({ css, tokens: { border, color, font, size } }) => ({
    root: css`
      box-sizing: border-box;
      max-width: 100%;
      margin: ${size.l} 0;
      padding: ${size.m};
      border: ${border.width.thin} solid ${color.border.plain};
      border-radius: ${border.radius.control};

      &:first-child {
        margin-top: 0;
      }

      & > :last-child {
        margin-bottom: 0;
      }
    `,
    fitted: css`
      width: fit-content;
    `,
    title: css`
      margin: 0 0 ${size.s};
      color: ${color.text.heading};
      font-size: ${font.size.m};
      font-weight: ${font.weight.bold};
      line-height: ${font.lineHeight.m};
    `,
  })
);

// Off a browser, charts draw at a fixed size, so the panel can shrink to them; in one, they fill it.
const isStatic = (environment: ComponentsRenderContext['environment']) =>
  (environment ?? (typeof document === 'undefined' ? 'node' : 'browser')) === 'node';

export const panelReactRenderer: Renderers<PanelNode, ComponentsPackTypes>['react'] = (
  node,
  { context, scope }
) => {
  const width = layoutWidthOf(context);
  const inner =
    width === undefined ? context : withLayoutWidth(context, Math.max(0, width - CHROME));
  return (
    <div
      {...nodeAnchor(context, node)}
      className={classNames(
        context,
        handles.root,
        isStatic(context?.environment) ? handles.fitted : undefined
      )}
    >
      {node.title && <h4 className={classNames(context, handles.title)}>{oneLine(node.title)}</h4>}
      {node.body.map((child, index) => (
        <React.Fragment key={index}>{scope.renderReact(child, inner)}</React.Fragment>
      ))}
    </div>
  );
};
