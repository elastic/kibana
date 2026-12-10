/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useCasesContext } from '../components/cases_context/use_cases_context';
import { hasDocReferences, useCheckDocumentAttachments } from './use_check_alert_attachments';
import { useFindCasesContainingAllSelectedDocuments } from './use_find_cases_containing_all_selected_alerts';

jest.mock('./use_find_cases_containing_all_selected_alerts');
jest.mock('../components/cases_context/use_cases_context');

const mockUseCasesContext = useCasesContext as jest.Mock;

const cases = [{ id: 'case-1' }, { id: 'case-2' }];

describe('hasDocReferences', () => {
  it('returns true for an alert attachment', () => {
    expect(hasDocReferences({ alertId: 'alert-1' })).toBe(true);
  });

  it('returns true for an event attachment', () => {
    expect(hasDocReferences({ eventId: 'event-1' })).toBe(true);
  });

  it('returns true for an external reference attachment', () => {
    expect(hasDocReferences({ externalReferenceId: 'ext-1' })).toBe(true);
  });

  it('returns true for a unified attachment with attachmentId (e.g. entity or chat)', () => {
    expect(hasDocReferences({ attachmentId: 'user:alice@host@default' })).toBe(true);
    expect(hasDocReferences({ type: 'chat', attachmentId: 'conv-1', data: {} })).toBe(true);
  });

  it('returns false for saved-object-backed attachments carrying metadata.soType', () => {
    expect(
      hasDocReferences({
        type: 'dashboard',
        attachmentId: 'dash-1',
        metadata: { title: 'My Dashboard', soType: 'dashboard' },
      })
    ).toBe(false);
    expect(
      hasDocReferences({
        type: 'discover.session',
        attachmentId: 'search-1',
        metadata: { title: 'Discover', soType: 'search' },
      })
    ).toBe(false);
  });

  it('returns false when no document reference field is present', () => {
    expect(hasDocReferences({ type: 'lens', data: {} })).toBe(false);
  });

  it('returns false for non-object values', () => {
    expect(hasDocReferences(null)).toBe(false);
    expect(hasDocReferences('attachmentId')).toBe(false);
  });
});

describe('useCheckDocumentAttachments', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseCasesContext.mockReturnValue({ owner: ['securitySolution'] });
    (useFindCasesContainingAllSelectedDocuments as jest.Mock).mockReturnValue({
      data: { casesWithAllAttachments: [] },
      isFetching: false,
    });
  });

  it('calls useFindCasesContainingAllSelectedDocuments with selected document IDs and case IDs', () => {
    const getAttachments = jest
      .fn()
      .mockReturnValue([
        { alertId: 'alert-1' },
        { eventId: 'event-1' },
        { alertId: 'alert-2', eventId: 'event-2' },
        { externalReferenceId: 'external-ref-1' },
        { comment: 'ignore-me' },
      ]);

    renderHook(() => useCheckDocumentAttachments({ cases, getAttachments }));

    expect(getAttachments).toHaveBeenCalledWith({ theCase: { owner: 'securitySolution' } });
    expect(useFindCasesContainingAllSelectedDocuments).toHaveBeenCalledWith(
      ['alert-1', 'event-1', 'alert-2', 'event-2', 'external-ref-1'],
      ['case-1', 'case-2']
    );
  });

  it('calls getAttachments with theCase undefined when no owner is in context', () => {
    mockUseCasesContext.mockReturnValue({ owner: [] });
    const getAttachments = jest.fn().mockReturnValue([]);

    renderHook(() => useCheckDocumentAttachments({ cases, getAttachments }));

    expect(getAttachments).toHaveBeenCalledWith({ theCase: undefined });
  });

  it('collects document IDs for callbacks that branch on theCase being defined', () => {
    // mirrors consumers (e.g. ML, Osquery) whose getAttachments returns [] when theCase
    // is falsy; a synthesized owner-only theCase must still be truthy for them to work
    const getAttachments = jest
      .fn()
      .mockImplementation(({ theCase }) => (theCase ? [{ alertId: 'alert-1' }] : []));

    renderHook(() => useCheckDocumentAttachments({ cases, getAttachments }));

    expect(useFindCasesContainingAllSelectedDocuments).toHaveBeenCalledWith(
      ['alert-1'],
      ['case-1', 'case-2']
    );
  });

  it('extracts the attachmentId from an entity attachment so entities participate in dedup', () => {
    const entityId = 'user:alice@host@default';
    const getAttachments = jest.fn().mockReturnValue([
      {
        type: 'security.entity',
        attachmentId: entityId,
        metadata: { entityName: 'alice', entityType: 'user' },
      },
    ]);

    renderHook(() => useCheckDocumentAttachments({ cases, getAttachments }));

    expect(useFindCasesContainingAllSelectedDocuments).toHaveBeenCalledWith(
      [entityId],
      ['case-1', 'case-2']
    );
  });

  it('extracts chat and entity attachmentIds while excluding saved-object-backed attachments', () => {
    const getAttachments = jest.fn().mockReturnValue([
      { type: 'chat', attachmentId: 'conv-1', data: { conversationId: 'conv-1' } },
      {
        type: 'security.entity',
        attachmentId: 'user:alice@host@default',
        metadata: { index: '.entities.*' },
      },
      {
        type: 'dashboard',
        attachmentId: 'dash-1',
        metadata: { title: 'Dashboard', soType: 'dashboard' },
      },
      {
        type: 'discover.session',
        attachmentId: 'search-1',
        metadata: { title: 'Discover', soType: 'search' },
      },
    ]);

    renderHook(() => useCheckDocumentAttachments({ cases, getAttachments }));

    expect(useFindCasesContainingAllSelectedDocuments).toHaveBeenCalledWith(
      ['conv-1', 'user:alice@host@default'],
      ['case-1', 'case-2']
    );
  });

  it('filters out empty document IDs', () => {
    const getAttachments = jest
      .fn()
      .mockReturnValue([
        { alertId: '' },
        { alertId: null },
        { eventId: undefined },
        { externalReferenceId: '' },
        { externalReferenceId: undefined },
        { eventId: 'event-1' },
        { externalReferenceId: 'external-ref-1' },
      ]);

    renderHook(() => useCheckDocumentAttachments({ cases, getAttachments }));

    expect(useFindCasesContainingAllSelectedDocuments).toHaveBeenCalledWith(
      ['event-1', 'external-ref-1'],
      ['case-1', 'case-2']
    );
  });

  it('flattens array-based document references including externalReferenceId', () => {
    const getAttachments = jest
      .fn()
      .mockReturnValue([
        { alertId: ['alert-1', 'alert-2'] },
        { alertId: 'alert-3' },
        { eventId: ['event-1'] },
        { externalReferenceId: ['external-ref-1', 'external-ref-2'] },
      ]);

    renderHook(() => useCheckDocumentAttachments({ cases, getAttachments }));

    expect(useFindCasesContainingAllSelectedDocuments).toHaveBeenCalledWith(
      ['alert-1', 'alert-2', 'alert-3', 'event-1', 'external-ref-1', 'external-ref-2'],
      ['case-1', 'case-2']
    );
  });

  it('returns disabled cases and loading state from query results', () => {
    (useFindCasesContainingAllSelectedDocuments as jest.Mock).mockReturnValue({
      data: undefined,
      isFetching: true,
      isInitialLoading: true,
    });

    const { result } = renderHook(() =>
      useCheckDocumentAttachments({
        cases,
        getAttachments: () => [],
      })
    );

    expect(result.current.disabledCases).toEqual(new Set());
    expect(result.current.isLoading).toBe(true);
    expect(result.current.isInitialLoading).toBe(true);
  });

  it('does not report a background refetch as the initial load', () => {
    (useFindCasesContainingAllSelectedDocuments as jest.Mock).mockReturnValue({
      data: { casesWithAllAttachments: ['case-2'] },
      isFetching: true,
      isInitialLoading: false,
    });

    const { result } = renderHook(() =>
      useCheckDocumentAttachments({
        cases,
        getAttachments: () => [],
      })
    );

    expect(result.current.disabledCases).toEqual(new Set(['case-2']));
    expect(result.current.isLoading).toBe(true);
    expect(result.current.isInitialLoading).toBe(false);
  });

  it('returns an empty disabled cases set when query data is not available', () => {
    (useFindCasesContainingAllSelectedDocuments as jest.Mock).mockReturnValue({
      data: undefined,
      isFetching: false,
    });

    const { result } = renderHook(() =>
      useCheckDocumentAttachments({
        cases,
        getAttachments: () => [],
      })
    );

    expect(result.current.disabledCases).toEqual(new Set());
    expect(result.current.isLoading).toBe(false);
  });

  it('uses empty selected documents when getAttachments is not provided', () => {
    renderHook(() => useCheckDocumentAttachments({ cases }));

    expect(useFindCasesContainingAllSelectedDocuments).toHaveBeenCalledWith(
      [],
      ['case-1', 'case-2']
    );
  });
});
