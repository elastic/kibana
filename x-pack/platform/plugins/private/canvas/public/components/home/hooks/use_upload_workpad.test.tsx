/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, waitFor } from '@testing-library/react';
import { useNotifyService } from '../../../services';
import { useImportWorkpad as useImportWorkpadHook } from './use_import_workpad';
import { useImportWorkpad } from './use_upload_workpad';

jest.mock('../../../services', () => ({ useNotifyService: jest.fn() }));
jest.mock('./use_import_workpad', () => ({ useImportWorkpad: jest.fn() }));

const mockUseNotifyService = useNotifyService as jest.Mock;
const mockUseImportWorkpadHook = useImportWorkpadHook as jest.Mock;

describe('useImportWorkpad', () => {
  it('accepts a .json workpad without a browser supplied MIME type', async () => {
    const warning = jest.fn();
    const importWorkpad = jest.fn().mockResolvedValue(undefined);
    const onComplete = jest.fn();
    mockUseNotifyService.mockReturnValue({ warning, error: jest.fn() });
    mockUseImportWorkpadHook.mockReturnValue(importWorkpad);

    const { result } = renderHook(() => useImportWorkpad());
    const file = new File(['{"pages":[{}],"assets":{}}'], 'workpad.json');

    result.current(file, onComplete);

    await waitFor(() => expect(importWorkpad).toHaveBeenCalledTimes(1));
    expect(warning).not.toHaveBeenCalled();
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
});
