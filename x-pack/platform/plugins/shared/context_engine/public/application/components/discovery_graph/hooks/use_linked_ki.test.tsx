/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, renderHook, screen } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@kbn/i18n-react';
import { ENTITY_TYPE_PREFIX, FACT_TYPE_PREFIX } from '../../../../../common/dreaming';
import type { GetKiResponse } from '../../../../../common/http_api/knowledge_indicators';
import { getNodeId } from '../helpers';
import { packTypeLayout } from '../graph/layout/pack_layout';
import { DiscoveryGraphNotices } from '../graph/canvas/discovery_graph_notices';
import type { DiscoveryFocus, DiscoveryLayout } from '../types';
import { useLinkedKi } from './use_linked_ki';

const mockUseKi = jest.fn();

jest.mock('../../../hooks/use_ki', () => ({
  useKi: (args: { aiIndexId: string; kiId: string; enabled?: boolean }) => mockUseKi(args),
}));

const AI_INDEX_ID = 'test-ai';
const KI_ID = 'ki-linked';
const KI_TYPE = `${FACT_TYPE_PREFIX}query`;
const OTHER_KI_TYPE = `${ENTITY_TYPE_PREFIX}user`;

const layout = packTypeLayout([
  { type: KI_TYPE, count: 4 },
  { type: OTHER_KI_TYPE, count: 2 },
]);

const factTypeId = getNodeId('type', KI_TYPE);
const otherTypeId = getNodeId('type', OTHER_KI_TYPE);

const kiResponse = (type: string, title: string): GetKiResponse => ({
  id: KI_ID,
  document: { type, title },
  resolved_references: [],
});

const emptyLayout: DiscoveryLayout = { nodes: [], byId: new Map() };

interface LinkedKiHookArgs {
  aiIndexId: string;
  kiId: string | undefined;
  layout: DiscoveryLayout;
  focus: DiscoveryFocus;
}

const baseArgs = (overrides: Partial<LinkedKiHookArgs> = {}): LinkedKiHookArgs => ({
  aiIndexId: AI_INDEX_ID,
  kiId: KI_ID,
  layout,
  focus: factTypeId,
  ...overrides,
});

const renderLinkedKi = (overrides: Partial<LinkedKiHookArgs> = {}) => {
  const args = baseArgs(overrides);
  const { result } = renderHook(() => useLinkedKi(args));
  return { result, args };
};

const renderNotices = (overrides: Partial<LinkedKiHookArgs> = {}) => {
  const { result } = renderLinkedKi(overrides);
  return render(
    <I18nProvider>
      <DiscoveryGraphNotices notices={result.current.notices} />
    </I18nProvider>
  );
};

describe('useLinkedKi', () => {
  beforeEach(() => {
    mockUseKi.mockReturnValue({ ki: undefined, error: undefined, isLoading: false });
  });

  it('returns linkedTypeId once useKi has data', () => {
    mockUseKi.mockReturnValue({
      ki: kiResponse(KI_TYPE, 'Linked title'),
      error: undefined,
      isLoading: false,
    });

    const { result } = renderLinkedKi();

    expect(mockUseKi).toHaveBeenCalledWith({
      aiIndexId: AI_INDEX_ID,
      kiId: KI_ID,
      enabled: true,
    });
    expect(result.current.linkedTypeId).toBe(factTypeId);
  });

  it('calls useKi with enabled false when kiId is undefined', () => {
    renderLinkedKi({ kiId: undefined });

    expect(mockUseKi).toHaveBeenCalledWith({
      aiIndexId: AI_INDEX_ID,
      kiId: '',
      enabled: false,
    });
  });

  it('sets linkedTypeId only when the layout contains that type node', () => {
    mockUseKi.mockReturnValue({
      ki: kiResponse(KI_TYPE, 'In layout'),
      error: undefined,
      isLoading: false,
    });

    const inLayout = renderLinkedKi();
    expect(inLayout.result.current.linkedTypeId).toBe(factTypeId);

    mockUseKi.mockReturnValue({
      ki: kiResponse('fact.unknown', 'Missing type'),
      error: undefined,
      isLoading: false,
    });

    const missingType = renderLinkedKi();
    expect(missingType.result.current.linkedTypeId).toBeUndefined();
  });

  it('returns the load error notice when useKi fails', () => {
    mockUseKi.mockReturnValue({
      ki: undefined,
      error: new Error('fetch failed'),
      isLoading: false,
    });

    renderNotices();

    expect(screen.getByTestId('contextDiscoveryGraphLinkedKiError')).toHaveTextContent(
      'fetch failed'
    );
    expect(screen.queryByTestId('contextDiscoveryGraphLinkedKiNotShown')).not.toBeInTheDocument();
  });

  it('returns the not-shown notice when the type is absent from a loaded layout', () => {
    mockUseKi.mockReturnValue({
      ki: kiResponse('fact.unknown', 'Off graph'),
      error: undefined,
      isLoading: false,
    });

    renderNotices();

    expect(screen.getByTestId('contextDiscoveryGraphLinkedKiNotShown')).toBeInTheDocument();
    expect(screen.queryByTestId('contextDiscoveryGraphLinkedKiError')).not.toBeInTheDocument();
  });

  it('does not show the not-shown notice while the layout is still empty', () => {
    mockUseKi.mockReturnValue({
      ki: kiResponse('fact.unknown', 'Off graph'),
      error: undefined,
      isLoading: false,
    });

    const { result } = renderLinkedKi({ layout: emptyLayout });

    expect(result.current.notices).toEqual([]);
  });

  it('returns the not-shown notice when focus is on its type', () => {
    mockUseKi.mockReturnValue({
      ki: kiResponse(KI_TYPE, 'Beyond first page'),
      error: undefined,
      isLoading: false,
    });

    const { result } = renderLinkedKi({ focus: factTypeId });

    render(
      <I18nProvider>
        <DiscoveryGraphNotices notices={result.current.notices} />
      </I18nProvider>
    );

    expect(screen.getByTestId('contextDiscoveryGraphLinkedKiNotShown')).toBeInTheDocument();
    expect(result.current.notices[0]?.severity).toBe('danger');
  });

  it.each([{ focus: otherTypeId }, { focus: undefined }])(
    'returns no notice when focus is $focus',
    ({ focus }) => {
      mockUseKi.mockReturnValue({
        ki: kiResponse(KI_TYPE, 'Visible type'),
        error: undefined,
        isLoading: false,
      });

      const { result } = renderLinkedKi({ focus });

      expect(result.current.notices).toEqual([]);
    }
  );
});
