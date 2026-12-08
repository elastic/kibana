/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { coreMock } from '@kbn/core/public/mocks';
import { toastsServiceMock } from '@kbn/core-notifications-browser-mocks/src/toasts_service.mock';
import type { EventAnnotationServiceType } from '@kbn/event-annotation-plugin/public';
import type {
  XYByValueAnnotationLayerConfig,
  XYAnnotationLayerConfig,
  XYVisualizationState,
  XYByReferenceAnnotationLayerConfig,
} from '../../types';
import { onSave, SaveModal } from './save_action';
import { renderWithI18n as render } from '@kbn/test-jest-helpers';
import { act } from '@testing-library/react';
import type {
  EventAnnotationGroupConfig,
  PointInTimeEventAnnotationConfig,
} from '@kbn/event-annotation-common';
import { SavedObjectSaveModal } from '@kbn/saved-objects-plugin/public';
import { taggingApiMock } from '@kbn/saved-objects-tagging-plugin/public/mocks';
import { dataViewPluginMocks } from '@kbn/data-views-plugin/public/mocks';
import type { DataView, DataViewSpec } from '@kbn/data-views-plugin/public';

jest.mock('@kbn/saved-objects-plugin/public', () => ({
  ...jest.requireActual('@kbn/saved-objects-plugin/public'),
  SavedObjectSaveModal: jest.fn(() => null),
}));

const mockSave = jest.fn();

const getMockEventAnnotationService = (savedId?: string) =>
  ({
    createAnnotationGroup: jest.fn(() => Promise.resolve({ id: savedId })),
    groupExistsWithTitle: jest.fn(() => Promise.resolve(false)),
    updateAnnotationGroup: jest.fn(),
    loadAnnotationGroup: jest.fn(),
    toExpression: jest.fn(),
    toFetchExpression: jest.fn(),
    renderEventAnnotationGroupSavedObjectFinder: jest.fn(),
  }) as Partial<EventAnnotationServiceType> as EventAnnotationServiceType;

describe('annotation group save action', () => {
  describe('save modal', () => {
    const modalSaveArgs = {
      newCopyOnSave: false,
    };

    beforeEach(() => {
      jest.mocked(SavedObjectSaveModal).mockClear();
    });

    it('reports new saved object attributes', async () => {
      const onSaveMock = jest.fn();
      const savedObjectsTagging = taggingApiMock.create();
      render(
        <SaveModal
          eventAnnotationService={getMockEventAnnotationService()}
          domElement={document.createElement('div')}
          onSave={onSaveMock}
          savedObjectsTagging={savedObjectsTagging}
          lastSavedTitle=""
          title=""
          description=""
          tags={[]}
          showCopyOnSave={false}
        />
      );

      const newTitle = 'title';
      const newDescription = 'description';
      const myTags = ['my', 'many', 'tags'];

      const options = jest.mocked(SavedObjectSaveModal).mock.lastCall?.[0].options;
      if (
        !React.isValidElement<
          React.ComponentProps<
            typeof savedObjectsTagging.ui.components.SavedObjectSaveModalTagSelector
          >
        >(options)
      ) {
        throw new Error('Expected tag selector options');
      }

      act(() => {
        options.props.onTagsSelected(myTags);
      });

      await jest.mocked(SavedObjectSaveModal).mock.lastCall?.[0].onSave({
        newTitle,
        newDescription,
        ...modalSaveArgs,
      });

      expect(onSaveMock).toHaveBeenCalledTimes(1);
      expect(onSaveMock.mock.calls[0]).toMatchInlineSnapshot(`
        Array [
          Object {
            "closeModal": [Function],
            "newCopyOnSave": false,
            "newDescription": "description",
            "newTags": Array [
              "my",
              "many",
              "tags",
            ],
            "newTitle": "title",
          },
        ]
      `);
    });

    it('shows existing saved object attributes', async () => {
      const savedObjectsTagging = taggingApiMock.create();

      const title = 'my title';
      const description = 'my description';
      const tags = ['my', 'tags'];

      render(
        <SaveModal
          eventAnnotationService={getMockEventAnnotationService()}
          domElement={document.createElement('div')}
          onSave={mockSave}
          savedObjectsTagging={savedObjectsTagging}
          lastSavedTitle=""
          title={title}
          description={description}
          tags={tags}
          showCopyOnSave={true}
        />
      );

      const saveModal = jest.mocked(SavedObjectSaveModal).mock.lastCall?.[0];

      expect(saveModal?.title).toBe(title);
      expect(saveModal?.description).toBe(description);
      expect(saveModal?.showCopyOnSave).toBe(true);
      const options = saveModal?.options;
      if (
        !React.isValidElement<
          React.ComponentProps<
            typeof savedObjectsTagging.ui.components.SavedObjectSaveModalTagSelector
          >
        >(options)
      ) {
        throw new Error('Expected tag selector options');
      }
      expect(options.props.initialSelection).toEqual(tags);
    });
  });

  describe('save routine', () => {
    const coreStart = coreMock.createStart();
    const layerId = 'mylayerid';

    const byValueLayer: XYByValueAnnotationLayerConfig = {
      layerId,
      layerType: 'annotations',
      indexPatternId: 'some-index-pattern',
      ignoreGlobalFilters: false,
      annotations: [
        {
          id: 'some-annotation-id',
          type: 'manual',
          key: {
            type: 'point_in_time',
            timestamp: 'timestamp',
          },
        } as PointInTimeEventAnnotationConfig,
      ],
    };

    const savedId = 'saved-id-123';

    const getProps: () => Parameters<typeof onSave>[0] = () => {
      const dataViews = dataViewPluginMocks.createStartContract();
      dataViews.get.mockResolvedValue({
        isPersisted: () => true,
      } as Partial<DataView> as DataView);

      return {
        state: {
          preferredSeriesType: 'area',
          legend: { isVisible: true, position: 'bottom' },
          layers: [{ layerId } as XYAnnotationLayerConfig],
        } as XYVisualizationState,
        layer: byValueLayer,
        registerLibraryAnnotationGroup: jest.fn(),
        setState: jest.fn(),
        eventAnnotationService: getMockEventAnnotationService(savedId),
        toasts: toastsServiceMock.createStartContract(),
        modalOnSaveProps: {
          newTitle: 'my title',
          newDescription: 'my description',
          closeModal: jest.fn(),
          newTags: ['my-tag'],
          newCopyOnSave: false,
        },
        dataViews,
        goToAnnotationLibrary: () => Promise.resolve(),
        startServices: coreStart,
      };
    };

    let props: ReturnType<typeof getProps>;
    beforeEach(() => {
      props = getProps();
    });

    test('successful initial save', async () => {
      await onSave(props);

      const expectedConfig: EventAnnotationGroupConfig = {
        annotations: props.layer.annotations,
        indexPatternId: props.layer.indexPatternId,
        ignoreGlobalFilters: props.layer.ignoreGlobalFilters,
        title: props.modalOnSaveProps.newTitle,
        description: props.modalOnSaveProps.newDescription,
        tags: props.modalOnSaveProps.newTags,
      };

      expect(props.eventAnnotationService.createAnnotationGroup).toHaveBeenCalledWith(
        expectedConfig
      );

      expect(props.registerLibraryAnnotationGroup).toHaveBeenCalledWith({
        id: savedId,
        group: expectedConfig,
      });

      expect(props.modalOnSaveProps.closeModal).toHaveBeenCalled();

      expect((props.setState as jest.Mock).mock.calls).toMatchSnapshot();

      expect(props.toasts.addSuccess).toHaveBeenCalledTimes(1);
    });

    test('successful initial save with ad-hoc data view', async () => {
      const dataViewSpec = {
        id: 'some-adhoc-data-view-id',
      } as DataViewSpec;

      (props.dataViews.get as jest.Mock).mockResolvedValueOnce({
        isPersisted: () => false, // ad-hoc
        toSpec: () => dataViewSpec,
      } as Partial<DataView>);

      await onSave(props);

      const expectedConfig: EventAnnotationGroupConfig = {
        annotations: props.layer.annotations,
        indexPatternId: props.layer.indexPatternId,
        ignoreGlobalFilters: props.layer.ignoreGlobalFilters,
        title: props.modalOnSaveProps.newTitle,
        description: props.modalOnSaveProps.newDescription,
        tags: props.modalOnSaveProps.newTags,
        dataViewSpec,
      };

      expect(props.eventAnnotationService.createAnnotationGroup).toHaveBeenCalledWith(
        expectedConfig
      );

      expect(props.registerLibraryAnnotationGroup).toHaveBeenCalledWith({
        id: savedId,
        group: expectedConfig,
      });

      expect(props.modalOnSaveProps.closeModal).toHaveBeenCalled();

      expect((props.setState as jest.Mock).mock.calls).toMatchSnapshot();

      expect(props.toasts.addSuccess).toHaveBeenCalledTimes(1);
    });

    test('saves a layer of an ES|QL chart as a group with no data view', async () => {
      (props.dataViews.get as jest.Mock).mockResolvedValueOnce({
        type: 'esql',
        isPersisted: () => false,
        toSpec: () => ({ id: 'esql-ad-hoc-data-view' }),
      } as Partial<DataView>);

      await onSave(props);

      expect(props.eventAnnotationService.createAnnotationGroup).toHaveBeenCalledWith({
        annotations: props.layer.annotations,
        indexPatternId: undefined,
        ignoreGlobalFilters: props.layer.ignoreGlobalFilters,
        title: props.modalOnSaveProps.newTitle,
        description: props.modalOnSaveProps.newDescription,
        tags: props.modalOnSaveProps.newTags,
        dataViewSpec: undefined,
      });
    });

    test('failed initial save', async () => {
      (props.eventAnnotationService.createAnnotationGroup as jest.Mock).mockRejectedValue(
        new Error('oh noooooo')
      );

      await onSave(props);

      expect(props.eventAnnotationService.createAnnotationGroup).toHaveBeenCalledWith({
        annotations: props.layer.annotations,
        indexPatternId: props.layer.indexPatternId,
        ignoreGlobalFilters: props.layer.ignoreGlobalFilters,
        title: props.modalOnSaveProps.newTitle,
        description: props.modalOnSaveProps.newDescription,
        tags: props.modalOnSaveProps.newTags,
      });

      expect(props.toasts.addError).toHaveBeenCalledTimes(1);

      expect(props.registerLibraryAnnotationGroup).not.toHaveBeenCalled();

      expect(props.modalOnSaveProps.closeModal).not.toHaveBeenCalled();

      expect(props.setState).not.toHaveBeenCalled();

      expect(props.toasts.addSuccess).not.toHaveBeenCalled();
    });

    test('updating an existing group', async () => {
      const annotationGroupId = 'my-group-id';

      const byReferenceLayer: XYByReferenceAnnotationLayerConfig = {
        ...props.layer,
        annotationGroupId,
        __lastSaved: {
          ...props.layer,
          title: 'old title',
          description: 'old description',
          tags: [],
        },
      };

      await onSave({ ...props, layer: byReferenceLayer });

      expect(props.eventAnnotationService.createAnnotationGroup).not.toHaveBeenCalled();

      expect(props.eventAnnotationService.updateAnnotationGroup).toHaveBeenCalledWith(
        {
          annotations: props.layer.annotations,
          indexPatternId: props.layer.indexPatternId,
          ignoreGlobalFilters: props.layer.ignoreGlobalFilters,
          title: props.modalOnSaveProps.newTitle,
          description: props.modalOnSaveProps.newDescription,
          tags: props.modalOnSaveProps.newTags,
        },
        annotationGroupId
      );

      expect(props.modalOnSaveProps.closeModal).toHaveBeenCalled();

      expect((props.setState as jest.Mock).mock.calls).toMatchSnapshot();

      expect(props.toasts.addSuccess).toHaveBeenCalledTimes(1);
    });

    test('saving an existing group as new', async () => {
      const annotationGroupId = 'my-group-id';

      const byReferenceLayer: XYByReferenceAnnotationLayerConfig = {
        ...props.layer,
        annotationGroupId,
        __lastSaved: {
          ...props.layer,
          title: 'old title',
          description: 'old description',
          tags: [],
        },
      };

      await onSave({
        ...props,
        layer: byReferenceLayer,
        modalOnSaveProps: { ...props.modalOnSaveProps, newCopyOnSave: true },
      });

      expect(props.eventAnnotationService.updateAnnotationGroup).not.toHaveBeenCalled();

      const expectedConfig: EventAnnotationGroupConfig = {
        annotations: props.layer.annotations,
        indexPatternId: props.layer.indexPatternId,
        ignoreGlobalFilters: props.layer.ignoreGlobalFilters,
        title: props.modalOnSaveProps.newTitle,
        description: props.modalOnSaveProps.newDescription,
        tags: props.modalOnSaveProps.newTags,
      };

      expect(props.eventAnnotationService.createAnnotationGroup).toHaveBeenCalledWith(
        expectedConfig
      );

      expect(props.registerLibraryAnnotationGroup).toHaveBeenCalledWith({
        id: savedId,
        group: expectedConfig,
      });

      expect(props.modalOnSaveProps.closeModal).toHaveBeenCalled();

      expect((props.setState as jest.Mock).mock.calls).toMatchSnapshot();

      expect(props.toasts.addSuccess).toHaveBeenCalledTimes(1);
    });
  });
});
