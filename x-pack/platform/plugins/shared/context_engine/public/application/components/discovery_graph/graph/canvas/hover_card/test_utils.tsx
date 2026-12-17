/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { render, type RenderResult } from '@testing-library/react';
import React from 'react';
import type { DiscoveryNode } from '../../../types';

export const AI_INDEX_ID = 'ai-index-test';

export const makeGroupNode = (overrides: Partial<DiscoveryNode> = {}): DiscoveryNode => ({
  id: 'group:fact',
  level: 'group',
  groupId: 'fact',
  key: 'fact',
  label: 'Facts',
  cx: 0,
  cy: 0,
  r: 40,
  ...overrides,
});

export const makeTypeNode = (overrides: Partial<DiscoveryNode> = {}): DiscoveryNode => ({
  id: 'type:playbook',
  level: 'type',
  groupId: 'fact',
  key: 'playbook',
  label: 'Playbook',
  count: 2,
  parentId: 'group:fact',
  cx: 10,
  cy: 10,
  r: 24,
  ...overrides,
});

export const makeKiNode = (overrides: Partial<DiscoveryNode> = {}): DiscoveryNode => ({
  id: 'ki:backing-1:ki-42',
  level: 'ki',
  groupId: 'fact',
  key: 'backing-1:ki-42',
  label: 'KI label',
  parentId: 'type:playbook',
  cx: 20,
  cy: 20,
  r: 12,
  dotR: 3,
  ki: { id: 'ki-42', index: 'backing-1' },
  ...overrides,
});

export const makeDomRect = (width: number, height: number): DOMRect => ({
  x: 0,
  y: 0,
  width,
  height,
  top: 0,
  right: width,
  bottom: height,
  left: 0,
  toJSON: () => ({}),
});

export const renderWithProviders = (ui: React.ReactElement): RenderResult =>
  render(
    <EuiProvider>
      <I18nProvider>{ui}</I18nProvider>
    </EuiProvider>
  );
