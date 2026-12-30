/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { FACT_TYPE_PREFIX } from '../../../../../common/dreaming';
import { getNodeId } from '../helpers';
import { packTypeLayout } from '../graph/layout/pack_layout';
import type { DiscoveryFocus } from '../types';
import { useFlyToLinkedKi } from './use_fly_to_linked_ki';

const mockUseReactFlow = jest.fn();
const mockGoToFocus = jest.fn();

jest.mock('@xyflow/react', () => ({
  useReactFlow: () => mockUseReactFlow(),
}));

packTypeLayout([{ type: `${FACT_TYPE_PREFIX}query`, count: 4 }]);
const factTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}query`);

interface FlyHookProps {
  kiId: string | undefined;
  linkedTypeId: string | undefined;
  isShown: boolean;
  focus: DiscoveryFocus;
}

const renderFlyToLinkedKi = (
  initialProps: FlyHookProps
): {
  rerender: (next: FlyHookProps) => void;
} => {
  const { rerender } = renderHook(
    (props) =>
      useFlyToLinkedKi({
        kiId: props.kiId,
        linkedTypeId: props.linkedTypeId,
        isShown: props.isShown,
        focus: props.focus,
        goToFocus: mockGoToFocus,
      }),
    { initialProps }
  );
  return {
    rerender: (next) => rerender(next),
  };
};

const baseFlyProps = (overrides: Partial<FlyHookProps> = {}): FlyHookProps => ({
  kiId: 'ki-a',
  linkedTypeId: factTypeId,
  isShown: false,
  focus: undefined,
  ...overrides,
});

describe('useFlyToLinkedKi', () => {
  beforeEach(() => {
    mockGoToFocus.mockClear();
    mockUseReactFlow.mockReturnValue({ viewportInitialized: true });
  });

  it('calls goToFocus once with linkedTypeId, not again on rerender with the new focus', () => {
    const { rerender } = renderFlyToLinkedKi(baseFlyProps());

    expect(mockGoToFocus).toHaveBeenCalledTimes(1);
    expect(mockGoToFocus).toHaveBeenCalledWith(factTypeId);

    rerender(baseFlyProps({ focus: factTypeId }));

    expect(mockGoToFocus).toHaveBeenCalledTimes(1);
  });

  it('does not fly to the linked type before the React Flow viewport is ready', () => {
    mockUseReactFlow.mockReturnValue({ viewportInitialized: false });

    const { rerender } = renderFlyToLinkedKi(baseFlyProps());

    expect(mockGoToFocus).not.toHaveBeenCalled();

    mockUseReactFlow.mockReturnValue({ viewportInitialized: true });
    rerender(baseFlyProps());

    expect(mockGoToFocus).toHaveBeenCalledTimes(1);
    expect(mockGoToFocus).toHaveBeenCalledWith(factTypeId);
  });

  it('does not fly when the graph is already focused on the linked type', () => {
    renderFlyToLinkedKi(baseFlyProps({ focus: factTypeId }));

    expect(mockGoToFocus).not.toHaveBeenCalled();
  });

  it('does not fly again after focus moves away while the URL KI is still not drawn', () => {
    const otherTypeId = getNodeId('type', `${FACT_TYPE_PREFIX}policy`);
    const { rerender } = renderFlyToLinkedKi(baseFlyProps());

    expect(mockGoToFocus).toHaveBeenCalledTimes(1);

    rerender(baseFlyProps({ focus: otherTypeId }));

    expect(mockGoToFocus).toHaveBeenCalledTimes(1);
  });

  it('flies when linkedTypeId arrives after kiId is set while the lookup is still loading', () => {
    const { rerender } = renderFlyToLinkedKi(
      baseFlyProps({ kiId: 'ki-a', linkedTypeId: undefined })
    );

    expect(mockGoToFocus).not.toHaveBeenCalled();

    rerender(baseFlyProps({ kiId: 'ki-a', linkedTypeId: factTypeId }));

    expect(mockGoToFocus).toHaveBeenCalledTimes(1);
    expect(mockGoToFocus).toHaveBeenCalledWith(factTypeId);
  });

  it('does not fly for a KI that was already shown and then disappears', () => {
    const { rerender } = renderFlyToLinkedKi(baseFlyProps({ kiId: 'ki-a', isShown: true }));

    expect(mockGoToFocus).not.toHaveBeenCalled();

    rerender(baseFlyProps({ kiId: 'ki-a', isShown: false, linkedTypeId: undefined }));

    expect(mockGoToFocus).not.toHaveBeenCalled();

    rerender(baseFlyProps({ kiId: 'ki-a', isShown: false, linkedTypeId: factTypeId }));

    expect(mockGoToFocus).not.toHaveBeenCalled();
  });

  it('flies again when the linked KI changes to another one and back', () => {
    const { rerender } = renderFlyToLinkedKi(baseFlyProps({ kiId: 'ki-a' }));

    expect(mockGoToFocus).toHaveBeenCalledTimes(1);
    expect(mockGoToFocus).toHaveBeenLastCalledWith(factTypeId);

    rerender(baseFlyProps({ kiId: 'ki-b' }));

    expect(mockGoToFocus).toHaveBeenCalledTimes(2);
    expect(mockGoToFocus).toHaveBeenLastCalledWith(factTypeId);

    rerender(baseFlyProps({ kiId: 'ki-a', focus: undefined }));

    expect(mockGoToFocus).toHaveBeenCalledTimes(3);
    expect(mockGoToFocus).toHaveBeenLastCalledWith(factTypeId);
  });

  it('flies again when kiId goes undefined and returns', () => {
    const { rerender } = renderFlyToLinkedKi(baseFlyProps({ kiId: 'ki-a' }));

    expect(mockGoToFocus).toHaveBeenCalledTimes(1);

    rerender(baseFlyProps({ kiId: undefined }));

    expect(mockGoToFocus).toHaveBeenCalledTimes(1);

    rerender(baseFlyProps({ kiId: 'ki-a', focus: undefined }));

    expect(mockGoToFocus).toHaveBeenCalledTimes(2);
    expect(mockGoToFocus).toHaveBeenLastCalledWith(factTypeId);
  });
});
