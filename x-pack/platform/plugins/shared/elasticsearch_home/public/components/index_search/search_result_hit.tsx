/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiPanel,
  EuiText,
  EuiTextBlockTruncate,
} from '@elastic/eui';
import type { estypes } from '@elastic/elasticsearch';
import { getHitSnippet, getHitTitle } from './search_utils';

interface SearchResultHitProps {
  hit: estypes.SearchHit;
  position: number;
  field: string;
  sourceField?: string;
  testSubjPrefix: string;
}

export const SearchResultHit = ({
  hit,
  position,
  field,
  sourceField,
  testSubjPrefix,
}: SearchResultHitProps): JSX.Element => (
  <li data-test-subj={`${testSubjPrefix}Hit`}>
    <EuiHorizontalRule margin="none" />
    <EuiPanel hasBorder={false} borderRadius="none" paddingSize="m">
      <EuiFlexGroup gutterSize="m" alignItems="flexStart" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiText size="s" color="subdued">
            {position + 1}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem css={{ minWidth: 0 }}>
          <EuiText size="s">
            <strong>{getHitTitle(hit)}</strong>
          </EuiText>
          <EuiText size="s" color="subdued">
            <EuiTextBlockTruncate lines={2}>
              {getHitSnippet(hit, field, sourceField)}
            </EuiTextBlockTruncate>
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiBadge color="hollow">{hit._score?.toFixed(2) ?? '-'}</EuiBadge>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  </li>
);
