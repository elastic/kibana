/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { useConnectorById, useLoadConnectors } from '@kbn/inference-connectors';
import {
  NIGHTSHIFT_DEFAULT_MODELS,
  NIGHTSHIFT_INVESTIGATION_INFERENCE_FEATURE_ID,
} from '@kbn/significant-events-schema';
import { useKibana } from '../../hooks/use_kibana';
import { useInvestigationModelBanner } from './use_investigation_model_banner';

jest.mock('../../hooks/use_kibana');
jest.mock('@kbn/inference-connectors', () => ({
  useConnectorById: jest.fn(),
  useLoadConnectors: jest.fn(),
}));

const mockUseKibana = useKibana as jest.Mock;
const mockUseLoadConnectors = useLoadConnectors as jest.Mock;
const mockUseConnectorById = useConnectorById as jest.Mock;

const recommended = { id: NIGHTSHIFT_DEFAULT_MODELS.investigation, name: 'Claude Sonnet 5.5' };
const other = { id: 'gpt-5.4', name: 'GPT-5.4' };
const another = { id: 'claude-opus', name: 'Claude Opus' };

const mockConnectors = (connectors: Array<{ id: string; name: string }>, soEntryFound: boolean) =>
  mockUseLoadConnectors.mockReturnValue({ data: connectors, isSuccess: true, soEntryFound });

// A lookup of a missing model succeeds with `undefined`, like `useConnectorById` on a 404.
const mockRecommendedLookup = ({ exists = true }: { exists?: boolean } = {}) =>
  mockUseConnectorById.mockImplementation(({ connectorId }: { connectorId?: string }) => ({
    data: exists && connectorId === recommended.id ? recommended : undefined,
    isSuccess: connectorId !== undefined,
  }));

describe('useInvestigationModelBanner', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockUseKibana.mockReturnValue({
      services: { http: { basePath: { get: () => '/s/team-a' } } },
    });
    mockRecommendedLookup();
  });

  it('loads the models of the investigation feature', () => {
    mockConnectors([recommended], false);

    renderHook(() => useInvestigationModelBanner());

    expect(mockUseLoadConnectors).toHaveBeenCalledWith(
      expect.objectContaining({ featureId: NIGHTSHIFT_INVESTIGATION_INFERENCE_FEATURE_ID })
    );
  });

  it('is hidden while no model is picked on the Feature settings page', () => {
    mockConnectors([other, recommended], false);

    const { result } = renderHook(() => useInvestigationModelBanner());

    expect(result.current.isVisible).toBe(false);
  });

  it('is hidden while the recommended model is picked', () => {
    mockConnectors([recommended, other], true);

    const { result } = renderHook(() => useInvestigationModelBanner());

    expect(result.current.isVisible).toBe(false);
    expect(mockUseConnectorById).toHaveBeenLastCalledWith(
      expect.objectContaining({ connectorId: undefined })
    );
  });

  it('is visible while another model is picked, naming both models', () => {
    mockConnectors([other], true);

    const { result } = renderHook(() => useInvestigationModelBanner());

    expect(result.current).toMatchObject({
      isVisible: true,
      configuredModelName: 'GPT-5.4',
      recommendedModelName: 'Claude Sonnet 5.5',
    });
  });

  it('falls back to the recommended model id when it is not available', () => {
    mockConnectors([other], true);
    mockRecommendedLookup({ exists: false });

    const { result } = renderHook(() => useInvestigationModelBanner());

    expect(result.current.recommendedModelName).toBe(NIGHTSHIFT_DEFAULT_MODELS.investigation);
  });

  it('stays hidden after it is dismissed, until another model is picked', () => {
    mockConnectors([other, recommended], true);

    const { result, rerender } = renderHook(() => useInvestigationModelBanner());
    act(() => result.current.dismiss());

    expect(result.current.isVisible).toBe(false);
    expect(
      window.localStorage.getItem('nightshift.investigationModelBanner.dismissed:/s/team-a')
    ).toBe(JSON.stringify(other.id));

    mockConnectors([another, recommended], true);
    rerender();

    expect(result.current.isVisible).toBe(true);
  });

  describe('while investigations have no usable model', () => {
    const regionDenied = <T extends { id: string; name: string }>(model: T) => ({
      ...model,
      metadata: { denied_by_region_policy: true },
    });

    it('is an error naming the recommended model id when it does not exist and nothing is picked', () => {
      mockConnectors([other], false);
      mockRecommendedLookup({ exists: false });

      const { result } = renderHook(() => useInvestigationModelBanner());

      expect(mockUseConnectorById).toHaveBeenLastCalledWith(
        expect.objectContaining({ connectorId: recommended.id })
      );
      expect(result.current).toMatchObject({
        isVisible: true,
        unavailableReason: 'recommendedModelUnavailable',
        recommendedModelName: NIGHTSHIFT_DEFAULT_MODELS.investigation,
      });
    });

    it('is an error when the region policy blocks the recommended model and nothing is picked', () => {
      mockConnectors([other], false);
      mockUseConnectorById.mockReturnValue({ data: regionDenied(recommended), isSuccess: true });

      const { result } = renderHook(() => useInvestigationModelBanner());

      expect(result.current).toMatchObject({
        isVisible: true,
        unavailableReason: 'recommendedModelUnavailable',
        recommendedModelName: 'Claude Sonnet 5.5',
      });
    });

    it('is an error when none of the picked models exist', () => {
      mockConnectors([], true);

      const { result } = renderHook(() => useInvestigationModelBanner());

      expect(result.current).toMatchObject({
        isVisible: true,
        unavailableReason: 'configuredModelUnavailable',
        configuredModelName: undefined,
      });
    });

    it('is an error when the region policy blocks the first picked model', () => {
      mockConnectors([regionDenied(other), another], true);

      const { result } = renderHook(() => useInvestigationModelBanner());

      expect(result.current).toMatchObject({
        isVisible: true,
        unavailableReason: 'configuredModelUnavailable',
        configuredModelName: 'GPT-5.4',
      });
    });

    it('is not reported while a usable model is picked, even if the recommended one does not exist', () => {
      mockConnectors([other], true);
      mockRecommendedLookup({ exists: false });

      const { result } = renderHook(() => useInvestigationModelBanner());

      expect(result.current).toMatchObject({ isVisible: true, unavailableReason: undefined });
    });

    it('is not reported before the models are loaded', () => {
      mockUseLoadConnectors.mockReturnValue({
        data: undefined,
        isSuccess: false,
        soEntryFound: false,
      });
      mockRecommendedLookup({ exists: false });

      const { result } = renderHook(() => useInvestigationModelBanner());

      expect(result.current.isVisible).toBe(false);
      expect(mockUseConnectorById).toHaveBeenLastCalledWith(
        expect.objectContaining({ connectorId: undefined })
      );
    });

    it('is not reported while the recommended model lookup is pending or failed', () => {
      mockConnectors([other], false);
      mockUseConnectorById.mockReturnValue({ data: undefined, isSuccess: false });

      const { result } = renderHook(() => useInvestigationModelBanner());

      expect(result.current.isVisible).toBe(false);
    });

    it('stays hidden after it is dismissed, without hiding the other-model warning', () => {
      mockConnectors([], true);

      const { result, rerender } = renderHook(() => useInvestigationModelBanner());
      act(() => result.current.dismiss());

      expect(result.current.isVisible).toBe(false);

      mockConnectors([other], true);
      rerender();

      expect(result.current).toMatchObject({ isVisible: true, unavailableReason: undefined });
    });
  });
});
