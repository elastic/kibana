/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { icon as warning } from '@elastic/eui/es/components/icon/assets/warning';
import { icon as sparkles } from '@elastic/eui/es/components/icon/assets/sparkles';
import { icon as question } from '@elastic/eui/es/components/icon/assets/question';
import { icon as logoSlack } from '@elastic/eui/es/components/icon/assets/logo_slack';
import { icon as bolt } from '@elastic/eui/es/components/icon/assets/bolt';
import { icon as chevronDoubleUp } from '@elastic/eui/es/components/icon/assets/chevron_double_right';
import { icon as chevronSingleUp } from '@elastic/eui/es/components/icon/assets/chevron_single_up';
import { icon as productNightshift } from '@elastic/eui/es/components/icon/assets/product_nightshift';
import { icon as magnify } from '@elastic/eui/es/components/icon/assets/magnify';
import { icon as productAgent } from '@elastic/eui/es/components/icon/assets/product_agent';
import { ICON_NAMES, GLYPHS } from './icon_glyph';

const EUI_ICONS = {
  warning,
  sparkles,
  question,
  logoSlack,
  bolt,
  chevronDoubleUp,
  chevronSingleUp,
  productNightshift,
  magnify,
  productAgent,
};

const pathsOf = (markup: string): string[] =>
  [...markup.matchAll(/<path ([^>]*)>/g)].map(([, attributes]) =>
    attributes.replace(/ ?clip-rule="[^"]*"/, '')
  );

describe('icon glyphs', () => {
  it.each(ICON_NAMES)('draws %s as EUI does', (name) => {
    const Eui = EUI_ICONS[name];
    const { viewBox, paths } = GLYPHS[name];
    const copy = renderToStaticMarkup(
      <svg viewBox={viewBox}>
        {paths.map(({ d, fill, fillRule }, index) => (
          <path key={index} fill={fill} fillRule={fillRule} d={d} />
        ))}
      </svg>
    );
    const eui = renderToStaticMarkup(<Eui />);

    expect(eui).toContain(`viewBox="${viewBox}"`);
    expect(pathsOf(copy).map((path) => path.split(' ').sort())).toEqual(
      pathsOf(eui).map((path) => path.split(' ').sort())
    );
  });
});
