/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act } from 'react-dom/test-utils';
import { setup, SetupResult, getProcessorValue, setupEnvironment } from './processor.helpers';

const BYTES_TYPE = 'bytes';

describe('Processor: Common Fields For All Processors', () => {
  let onUpdate: jest.Mock;
  let testBed: SetupResult;
  const { httpSetup } = setupEnvironment();

  beforeAll(() => {
    jest.useFakeTimers({ legacyFakeTimers: true });
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  beforeEach(async () => {
    onUpdate = jest.fn();

    await act(async () => {
      testBed = await setup(httpSetup, {
        value: {
          processors: [],
        },
        onFlyoutOpen: jest.fn(),
        onUpdate,
      });
    });
    testBed.component.update();
  });

  test('prevents form submission if required type field is not provided', async () => {
    const {
      actions: { addProcessor, saveNewProcessor },
      form,
    } = testBed;

    // Open flyout to add new processor
    addProcessor();
    // Click submit button without entering any fields
    await saveNewProcessor();

    // Expect form error as a processor type is required
    expect(form.getErrorsMessages()).toEqual(['A type is required.']);
  });

  test('saves with common fields set', async () => {
    const {
      actions: { addProcessor, saveNewProcessor, addProcessorType },
      form,
      find,
    } = testBed;

    // This test ensures that the common fields that are used across all processors
    // works and removes the need for those fields to be in every processors' test.

    // Open flyout to add new processor
    addProcessor();
    // Add type (the other fields are not visible until a type is selected)
    await addProcessorType(BYTES_TYPE);
    // Add "field" value (required)
    form.setInputValue('fieldNameField.input', 'field_1');

    form.toggleEuiSwitch('ignoreFailureSwitch.input');

    form.setInputValue('tagField.input', 'some_tag');

    // Edit the Code Editor
    const jsonContent = JSON.stringify({ content: "ctx?.network?.name == 'Guest'" });
    await find('mockCodeEditor').simulate('change', { jsonContent });

    // Save the field
    await saveNewProcessor();

    const processors = getProcessorValue(onUpdate, BYTES_TYPE);
    expect(processors[0].bytes).toEqual({
      field: 'field_1',
      ignore_failure: true,
      if: jsonContent,
      tag: 'some_tag',
      ignore_missing: undefined,
    });
  });
});

describe('Processor: Common Fields with a script object condition', () => {
  const ifScript = {
    source: "ctx['_dataId'] == params.dataId",
    lang: 'painless',
    params: { dataId: 'data-abc-123' },
  };
  const storedScript = { id: 'my_stored_condition', params: { dataId: 'data-abc-123' } };
  const UPDATED_TAG = 'updated_tag';

  let onUpdate: jest.Mock;
  let testBed: SetupResult;

  beforeAll(() => {
    jest.useFakeTimers({ legacyFakeTimers: true });
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  const renderAndOpenEditForm = async (condition: Record<string, unknown>) => {
    const { httpSetup } = setupEnvironment();
    await act(async () => {
      testBed = await setup(httpSetup, {
        value: {
          processors: [{ [BYTES_TYPE]: { field: 'field_1', if: condition } }],
        },
        onFlyoutOpen: jest.fn(),
        onUpdate,
      });
    });
    const { component, find } = testBed;
    component.update();

    await act(async () => {
      find('processors>0.manageItemButton').simulate('click');
    });
    component.update();
  };

  const getConditionEditorValue = () =>
    testBed
      .find('editProcessorForm')
      .find('[data-test-subj="mockCodeEditor"]')
      .prop('data-currentvalue');

  const setCondition = async (value: string) => {
    await act(async () => {
      testBed.find('mockCodeEditor').simulate('change', { jsonContent: value });
    });
    testBed.component.update();
  };

  const setTag = () => {
    testBed.form.setInputValue('tagField.input', UPDATED_TAG);
  };

  const submitAndGetBytesProcessor = async () => {
    const { component, find } = testBed;
    await act(async () => {
      find('editProcessorForm.submitButton').simulate('click');
      jest.advanceTimersByTime(0);
    });
    component.update();
    return getProcessorValue(onUpdate, BYTES_TYPE)[0].bytes;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    onUpdate = jest.fn();
  });

  test('renders the script source in the condition editor', async () => {
    await renderAndOpenEditForm(ifScript);

    expect(getConditionEditorValue()).toBe(ifScript.source);
  });

  test('preserves the script object when the condition is not edited', async () => {
    await renderAndOpenEditForm(ifScript);

    setTag();
    const bytesProcessor = await submitAndGetBytesProcessor();

    expect(bytesProcessor.tag).toBe(UPDATED_TAG);
    expect(bytesProcessor.if).toEqual(ifScript);
  });

  test('updates only the script source when the condition is edited', async () => {
    await renderAndOpenEditForm(ifScript);
    const updatedSource = "ctx['_dataId'] != params.dataId";

    await setCondition(updatedSource);
    const bytesProcessor = await submitAndGetBytesProcessor();

    expect(bytesProcessor.if).toEqual({ ...ifScript, source: updatedSource });
  });

  test('removes the condition when the editor is cleared', async () => {
    await renderAndOpenEditForm(ifScript);

    await setCondition('');
    const bytesProcessor = await submitAndGetBytesProcessor();

    expect(bytesProcessor.if).toBeUndefined();
  });

  test('preserves a stored script reference that has no source', async () => {
    await renderAndOpenEditForm(storedScript);
    expect(getConditionEditorValue()).toBe('');

    setTag();
    const bytesProcessor = await submitAndGetBytesProcessor();

    expect(bytesProcessor.tag).toBe(UPDATED_TAG);
    expect(bytesProcessor.if).toEqual(storedScript);
  });

  test('keeps the script params when a stored script reference is replaced by a source', async () => {
    await renderAndOpenEditForm(storedScript);
    const inlineSource = "ctx['_dataId'] == params.dataId";

    await setCondition(inlineSource);
    const bytesProcessor = await submitAndGetBytesProcessor();

    expect(bytesProcessor.if).toEqual({ source: inlineSource, params: storedScript.params });
  });
});
