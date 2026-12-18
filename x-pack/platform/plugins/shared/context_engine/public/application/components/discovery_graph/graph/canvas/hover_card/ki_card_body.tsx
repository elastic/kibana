/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { kiLabelCapitalizeCss } from '../../../../ki/shared/ki_type_display';
import type { KiNode } from '../../../types';
import { type HoverCardBodyProps, getParentLabel } from './hover_card_context';
import { HoverCardHeader } from './hover_card_header';

export const KiCardBody = ({ node, layout }: HoverCardBodyProps<KiNode>): React.ReactElement => {
  const typeLabel = getParentLabel(layout, node);

  return (
    <HoverCardHeader
      title={node.label}
      level="ki"
      subtitle={
        typeLabel === undefined ? undefined : <span css={kiLabelCapitalizeCss}>{typeLabel}</span>
      }
    />
  );
};
