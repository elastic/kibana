/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, act } from '@testing-library/react';
import { defaultInferenceEndpoints } from '@kbn/inference-common';
import { useModelSettingsForm } from './use_model_settings_form';
import { useRegisteredFeatures } from '../../hooks/use_registered_features';
import { useInferenceSettings, useSaveInferenceSettings } from '../../hooks/use_inference_settings';
import type { InferenceFeatureResponse as InferenceFeatureConfig } from '../../../common/types';

jest.mock('../../hooks/use_registered_features');
jest.mock('../../hooks/use_inference_settings');
const mockUseRegisteredFeatures = useRegisteredFeatures as jest.Mock;
const mockUseInferenceSettings = useInferenceSettings as jest.Mock;
const mockUseSaveInferenceSettings = useSaveInferenceSettings as jest.Mock;
const mockSaveSettings = jest.fn().mockResolvedValue(undefined);

const parentFeature: InferenceFeatureConfig = {
  featureId: 'search',
  featureName: 'Search',
  featureDescription: 'Search features',
  taskType: 'chat_completion',
  recommendedEndpoints: [],
};

const childFeature1: InferenceFeatureConfig = {
  featureId: 'child_1',
  parentFeatureId: 'search',
  featureName: 'Child 1',
  featureDescription: 'First child',
  taskType: 'chat_completion',
  recommendedEndpoints: ['endpoint-a', 'endpoint-b'],
};

const childFeature2: InferenceFeatureConfig = {
  featureId: 'child_2',
  parentFeatureId: 'search',
  featureName: 'Child 2',
  featureDescription: 'Second child',
  taskType: 'chat_completion',
  recommendedEndpoints: ['endpoint-c'],
};

const allFeatures = [parentFeature, childFeature1, childFeature2];

describe('useModelSettingsForm', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseRegisteredFeatures.mockReturnValue({ features: allFeatures, isLoading: false });
    mockUseInferenceSettings.mockReturnValue({ data: undefined, isLoading: false });
    mockUseSaveInferenceSettings.mockReturnValue({
      mutateAsync: mockSaveSettings,
      isLoading: false,
    });
  });

  it('groups features into sections by parentFeatureId', () => {
    const { result } = renderHook(() => useModelSettingsForm());

    expect(result.current.sections).toHaveLength(1);
    expect(result.current.sections[0].featureId).toBe('search');
    expect(result.current.sections[0].featureName).toBe('Search');
    expect(result.current.sections[0].children).toHaveLength(2);
  });

  it('reset restores the saved assignments and clears the dirty state', () => {
    const { result } = renderHook(() => useModelSettingsForm());

    act(() => {
      result.current.updateEndpoints('child_1', ['endpoint-z']);
    });
    expect(result.current.isDirty).toBe(true);

    act(() => {
      result.current.reset();
    });

    expect(result.current.isDirty).toBe(false);
    expect(result.current.assignments).toEqual({
      child_1: ['endpoint-a', 'endpoint-b'],
      child_2: ['endpoint-c'],
    });
  });

  it('initializes assignments from recommendedEndpoints when no saved data', () => {
    const { result } = renderHook(() => useModelSettingsForm());

    expect(result.current.assignments).toEqual({
      child_1: ['endpoint-a', 'endpoint-b'],
      child_2: ['endpoint-c'],
    });
    expect(result.current.isDirty).toBe(false);
  });

  it('exposes effective recommended endpoints per child feature', () => {
    const { result } = renderHook(() => useModelSettingsForm());

    expect(result.current.effectiveRecommendedEndpoints).toEqual({
      child_1: ['endpoint-a', 'endpoint-b'],
      child_2: ['endpoint-c'],
    });
  });

  it('uses saved settings over recommendedEndpoints', () => {
    mockUseInferenceSettings.mockReturnValue({
      data: {
        data: {
          features: [{ feature_id: 'child_1', endpoints: [{ id: 'saved-1' }] }],
        },
      },
      isLoading: false,
    });

    const { result } = renderHook(() => useModelSettingsForm());

    expect(result.current.assignments.child_1).toEqual(['saved-1']);
    expect(result.current.assignments.child_2).toEqual(['endpoint-c']);
  });

  it('groups invalid endpoints by task type so a shared id flags only its own task type', () => {
    mockUseInferenceSettings.mockReturnValue({
      data: {
        data: { features: [] },
        invalidEndpoints: [{ id: 'shared-1', taskType: 'decision' }],
      },
      isLoading: false,
    });

    const { result } = renderHook(() => useModelSettingsForm());

    expect(result.current.invalidEndpointIdsByTaskType.get('decision')).toEqual(
      new Set(['shared-1'])
    );
    expect(result.current.invalidEndpointIdsByTaskType.get('chat_completion')).toBeUndefined();
  });

  it('falls back to recommendedEndpoints when saved data has empty endpoints', () => {
    mockUseInferenceSettings.mockReturnValue({
      data: {
        data: {
          features: [{ feature_id: 'child_1', endpoints: [] }],
        },
      },
      isLoading: false,
    });

    const { result } = renderHook(() => useModelSettingsForm());

    expect(result.current.assignments.child_1).toEqual(['endpoint-a', 'endpoint-b']);
  });

  it('tracks isDirty when assignments change', () => {
    const { result } = renderHook(() => useModelSettingsForm());

    expect(result.current.isDirty).toBe(false);

    act(() => {
      result.current.updateEndpoints('child_1', ['endpoint-x']);
    });

    expect(result.current.isDirty).toBe(true);
  });

  it('isDirty returns false when reverted to defaults', () => {
    const { result } = renderHook(() => useModelSettingsForm());

    act(() => {
      result.current.updateEndpoints('child_1', ['endpoint-x']);
    });
    expect(result.current.isDirty).toBe(true);

    act(() => {
      result.current.updateEndpoints('child_1', ['endpoint-a', 'endpoint-b']);
    });
    expect(result.current.isDirty).toBe(false);
  });

  it('save calls saveSettings with correct API format', () => {
    const { result } = renderHook(() => useModelSettingsForm());

    act(() => {
      result.current.updateEndpoints('child_1', ['ep-1', 'ep-2']);
    });
    act(() => {
      result.current.save();
    });

    expect(mockSaveSettings).toHaveBeenCalledWith({
      features: [{ feature_id: 'child_1', endpoints: [{ id: 'ep-1' }, { id: 'ep-2' }] }],
    });
  });

  describe('saved model parameters', () => {
    const savedWithParameters = {
      data: {
        data: {
          features: [
            {
              feature_id: 'child_1',
              endpoints: [
                {
                  id: 'endpoint-a',
                  parameters: { reasoning: { effort: 'high' } },
                },
                { id: 'endpoint-b' },
              ],
            },
          ],
        },
      },
      isLoading: false,
    };

    it('keeps saved parameters when an unrelated feature is saved', () => {
      mockUseInferenceSettings.mockReturnValue(savedWithParameters);
      const { result } = renderHook(() => useModelSettingsForm());

      act(() => {
        result.current.updateEndpoints('child_2', ['ep-1']);
      });
      act(() => {
        result.current.save();
      });

      expect(mockSaveSettings).toHaveBeenCalledWith({
        features: [
          {
            feature_id: 'child_1',
            endpoints: [
              { id: 'endpoint-a', parameters: { reasoning: { effort: 'high' } } },
              { id: 'endpoint-b' },
            ],
          },
          { feature_id: 'child_2', endpoints: [{ id: 'ep-1' }] },
        ],
      });
    });

    it('keeps parameters for retained endpoints when endpoints are reordered or added', () => {
      mockUseInferenceSettings.mockReturnValue(savedWithParameters);
      const { result } = renderHook(() => useModelSettingsForm());

      act(() => {
        result.current.updateEndpoints('child_1', ['endpoint-b', 'endpoint-a', 'ep-new']);
      });
      act(() => {
        result.current.save();
      });

      expect(mockSaveSettings).toHaveBeenCalledWith({
        features: [
          {
            feature_id: 'child_1',
            endpoints: [
              { id: 'endpoint-b' },
              { id: 'endpoint-a', parameters: { reasoning: { effort: 'high' } } },
              { id: 'ep-new' },
            ],
          },
        ],
      });
    });

    it('removes the override and its parameters when reset to recommended endpoints', () => {
      mockUseInferenceSettings.mockReturnValue({
        data: {
          data: {
            features: [
              {
                feature_id: 'child_1',
                endpoints: [
                  { id: 'endpoint-a', parameters: { reasoning: { effort: 'high' } } },
                  { id: 'ep-custom' },
                ],
              },
            ],
          },
        },
        isLoading: false,
      });
      const { result } = renderHook(() => useModelSettingsForm());

      act(() => {
        result.current.updateEndpoints('child_1', ['endpoint-a', 'endpoint-b']);
        result.current.updateEfforts('child_1', {});
      });
      act(() => {
        result.current.save();
      });

      expect(mockSaveSettings).toHaveBeenCalledWith({ features: [] });
    });

    it('drops parameters when their endpoint is removed', () => {
      mockUseInferenceSettings.mockReturnValue(savedWithParameters);
      const { result } = renderHook(() => useModelSettingsForm());

      act(() => {
        result.current.updateEndpoints('child_1', ['endpoint-b']);
      });
      act(() => {
        result.current.updateEndpoints('child_2', ['ep-1']);
      });
      act(() => {
        result.current.save();
      });

      expect(mockSaveSettings).toHaveBeenCalledWith({
        features: [
          { feature_id: 'child_1', endpoints: [{ id: 'endpoint-b' }] },
          { feature_id: 'child_2', endpoints: [{ id: 'ep-1' }] },
        ],
      });
    });

    it('initializes efforts from saved parameters', () => {
      mockUseInferenceSettings.mockReturnValue(savedWithParameters);
      const { result } = renderHook(() => useModelSettingsForm());

      expect(result.current.efforts.child_1).toEqual({ 'endpoint-a': 'high' });
    });

    it('saves an effort set on recommended endpoints', () => {
      const { result } = renderHook(() => useModelSettingsForm());

      act(() => {
        result.current.updateEfforts('child_1', { 'endpoint-b': 'none' });
      });
      expect(result.current.dirtyFeatureIds.has('child_1')).toBe(true);
      act(() => {
        result.current.save();
      });

      expect(mockSaveSettings).toHaveBeenCalledWith({
        features: [
          {
            feature_id: 'child_1',
            endpoints: [
              { id: 'endpoint-a' },
              { id: 'endpoint-b', parameters: { reasoning: { effort: 'none' } } },
            ],
          },
        ],
      });
    });

    it('drops the override when its only saved effort is removed', () => {
      mockUseInferenceSettings.mockReturnValue(savedWithParameters);
      const { result } = renderHook(() => useModelSettingsForm());

      act(() => {
        result.current.updateEfforts('child_1', {});
      });
      act(() => {
        result.current.save();
      });

      expect(mockSaveSettings).toHaveBeenCalledWith({ features: [] });
    });
  });

  describe('recommended efforts', () => {
    const featuresWithRecommendedEffort: InferenceFeatureConfig[] = [
      parentFeature,
      {
        ...childFeature1,
        recommendedEndpointParameters: {
          'endpoint-a': { reasoning: { effort: 'low' } },
          'endpoint-b': { reasoning: { effort: 'high' } },
        },
      },
      childFeature2,
    ];

    beforeEach(() => {
      mockUseRegisteredFeatures.mockReturnValue({
        features: featuresWithRecommendedEffort,
        isLoading: false,
      });
    });

    it('starts from the recommended efforts', () => {
      const { result } = renderHook(() => useModelSettingsForm());

      expect(result.current.effectiveRecommendedEfforts.child_1).toEqual({
        'endpoint-a': 'low',
        'endpoint-b': 'high',
      });
      expect(result.current.efforts.child_1).toEqual({ 'endpoint-a': 'low', 'endpoint-b': 'high' });
      expect(result.current.isDirty).toBe(false);
    });

    it('excludes a feature from the payload when efforts match the recommended ones', () => {
      const { result } = renderHook(() => useModelSettingsForm());

      act(() => {
        result.current.updateEndpoints('child_2', ['ep-1']);
      });
      act(() => {
        result.current.save();
      });

      expect(mockSaveSettings).toHaveBeenCalledWith({
        features: [{ feature_id: 'child_2', endpoints: [{ id: 'ep-1' }] }],
      });
    });

    it('keeps a saved override that removes a recommended effort when another feature is saved', () => {
      mockUseInferenceSettings.mockReturnValue({
        data: {
          data: {
            features: [
              {
                feature_id: 'child_1',
                endpoints: [
                  { id: 'endpoint-a', parameters: { reasoning: { effort: 'low' } } },
                  { id: 'endpoint-b' },
                ],
              },
            ],
          },
        },
        isLoading: false,
      });
      const { result } = renderHook(() => useModelSettingsForm());

      act(() => {
        result.current.updateEndpoints('child_2', ['ep-1']);
      });
      act(() => {
        result.current.save();
      });

      expect(mockSaveSettings).toHaveBeenCalledWith({
        features: [
          {
            feature_id: 'child_1',
            endpoints: [
              { id: 'endpoint-a', parameters: { reasoning: { effort: 'low' } } },
              { id: 'endpoint-b' },
            ],
          },
          { feature_id: 'child_2', endpoints: [{ id: 'ep-1' }] },
        ],
      });
    });

    it('includes recommended efforts when the feature endpoints are customized', () => {
      const { result } = renderHook(() => useModelSettingsForm());

      act(() => {
        result.current.updateEndpoints('child_1', ['endpoint-a']);
      });
      act(() => {
        result.current.save();
      });

      expect(mockSaveSettings).toHaveBeenCalledWith({
        features: [
          {
            feature_id: 'child_1',
            endpoints: [{ id: 'endpoint-a', parameters: { reasoning: { effort: 'low' } } }],
          },
        ],
      });
    });

    it('uses parent recommended efforts when the child has no recommendations', () => {
      mockUseRegisteredFeatures.mockReturnValue({
        features: [
          {
            ...parentFeature,
            recommendedEndpoints: ['endpoint-a'],
            recommendedEndpointParameters: { 'endpoint-a': { reasoning: { effort: 'medium' } } },
          },
          { ...childFeature1, recommendedEndpoints: [] },
        ],
        isLoading: false,
      });
      const { result } = renderHook(() => useModelSettingsForm());

      expect(result.current.effectiveRecommendedEfforts.child_1).toEqual({
        'endpoint-a': 'medium',
      });
    });
  });

  it('falls back to Kibana default endpoint when child and parent have no recommendations', () => {
    const childWithNoRecommended: InferenceFeatureConfig = {
      ...childFeature2,
      recommendedEndpoints: [],
    };
    mockUseRegisteredFeatures.mockReturnValue({
      features: [parentFeature, childFeature1, childWithNoRecommended],
      isLoading: false,
    });

    const { result } = renderHook(() => useModelSettingsForm());

    expect(result.current.assignments.child_2).toEqual([
      defaultInferenceEndpoints.KIBANA_DEFAULT_CHAT_COMPLETION,
    ]);
    expect(result.current.effectiveRecommendedEndpoints.child_2).toEqual([
      defaultInferenceEndpoints.KIBANA_DEFAULT_CHAT_COMPLETION,
    ]);
  });

  it('does not inherit chat models from a parent of another task type', () => {
    const parentWithEndpoints: InferenceFeatureConfig = {
      ...parentFeature,
      recommendedEndpoints: ['parent-chat-ep'],
    };
    const decisionChild: InferenceFeatureConfig = {
      ...childFeature2,
      taskType: 'decision',
      ignoreGlobalDefault: true,
      recommendedEndpoints: [],
    };
    mockUseRegisteredFeatures.mockReturnValue({
      features: [parentWithEndpoints, childFeature1, decisionChild],
      isLoading: false,
    });

    const { result } = renderHook(() => useModelSettingsForm());

    expect(result.current.assignments.child_2).toEqual([]);
    expect(result.current.effectiveRecommendedEndpoints.child_2).toEqual([]);
  });

  it('leaves a row empty when it ignores the global default and nothing is recommended', () => {
    const childWithNoRecommended: InferenceFeatureConfig = {
      ...childFeature2,
      recommendedEndpoints: [],
      ignoreGlobalDefault: true,
    };
    mockUseRegisteredFeatures.mockReturnValue({
      features: [parentFeature, childFeature1, childWithNoRecommended],
      isLoading: false,
    });

    const { result } = renderHook(() => useModelSettingsForm());

    expect(result.current.assignments.child_2).toEqual([]);
    expect(result.current.effectiveRecommendedEndpoints.child_2).toEqual([]);
  });

  it('falls back to parent recommendedEndpoints when parent has them and child has none', () => {
    const parentWithEndpoints: InferenceFeatureConfig = {
      ...parentFeature,
      recommendedEndpoints: ['parent-ep'],
    };
    const childWithNoRecommended: InferenceFeatureConfig = {
      ...childFeature2,
      recommendedEndpoints: [],
    };
    mockUseRegisteredFeatures.mockReturnValue({
      features: [parentWithEndpoints, childFeature1, childWithNoRecommended],
      isLoading: false,
    });

    const { result } = renderHook(() => useModelSettingsForm());

    expect(result.current.assignments.child_2).toEqual(['parent-ep']);
    expect(result.current.effectiveRecommendedEndpoints.child_2).toEqual(['parent-ep']);
  });

  it('save excludes features matching effective recommended endpoints from payload', () => {
    const childWithNoRecommended: InferenceFeatureConfig = {
      ...childFeature2,
      recommendedEndpoints: [],
    };
    mockUseRegisteredFeatures.mockReturnValue({
      features: [parentFeature, childFeature1, childWithNoRecommended],
      isLoading: false,
    });

    const { result } = renderHook(() => useModelSettingsForm());

    act(() => {
      result.current.updateEndpoints('child_1', ['ep-1']);
    });
    act(() => {
      result.current.save();
    });

    expect(mockSaveSettings).toHaveBeenCalledWith({
      features: [{ feature_id: 'child_1', endpoints: [{ id: 'ep-1' }] }],
    });
  });

  it('isLoading is true when any dependency is loading', () => {
    mockUseRegisteredFeatures.mockReturnValue({ features: [], isLoading: true });
    const { result } = renderHook(() => useModelSettingsForm());

    expect(result.current.isLoading).toBe(true);
  });

  it('exposes hasSavedObject false when no saved feature rows exist', () => {
    const { result } = renderHook(() => useModelSettingsForm());

    expect(result.current.hasSavedObject.child_1).toBe(false);
    expect(result.current.hasSavedObject.child_2).toBe(false);
  });

  it('sets hasSavedObject true only for features present in saved settings', () => {
    mockUseInferenceSettings.mockReturnValue({
      data: {
        data: {
          features: [{ feature_id: 'child_1', endpoints: [{ id: 'saved-1' }] }],
        },
      },
      isLoading: false,
    });

    const { result } = renderHook(() => useModelSettingsForm());

    expect(result.current.hasSavedObject.child_1).toBe(true);
    expect(result.current.hasSavedObject.child_2).toBe(false);
  });

  it('exposes dirtyFeatureIds when assignments differ from defaults', () => {
    const { result } = renderHook(() => useModelSettingsForm());

    expect(result.current.dirtyFeatureIds.size).toBe(0);

    act(() => {
      result.current.updateEndpoints('child_1', ['endpoint-x']);
    });

    expect(result.current.dirtyFeatureIds.has('child_1')).toBe(true);
  });
});
