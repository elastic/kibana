/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EuiThemeComputed } from '@elastic/eui';
import { changeDataViewStyles } from './change_dataview.styles';

const theme = {} as EuiThemeComputed;
const longName = 'a'.repeat(200);

describe('changeDataViewStyles', () => {
  describe('popoverContent', () => {
    it('uses at least the default width', () => {
      const { popoverContent } = changeDataViewStyles({
        dataViewsList: [{ id: 'id', title: 'short' }],
        theme,
      });

      expect(popoverContent.width).toBe(350);
    });

    it('grows with the longest data view name up to the maximum width', () => {
      const { popoverContent } = changeDataViewStyles({
        dataViewsList: [{ id: 'id', title: longName, name: longName }],
        theme,
      });

      expect(popoverContent.width).toBe(550);
    });

    it('never exceeds the width available in the popover panel', () => {
      const { popoverContent } = changeDataViewStyles({
        dataViewsList: [{ id: 'id', title: longName, name: longName }],
        theme,
      });

      expect(popoverContent.maxWidth).toBe('100%');
    });
  });

  describe('trigger', () => {
    it('limits the trigger width unless it is full width', () => {
      expect(changeDataViewStyles({ dataViewsList: [], theme }).trigger.maxWidth).toBe(350);
      expect(
        changeDataViewStyles({ dataViewsList: [], theme, fullWidth: true }).trigger.maxWidth
      ).toBeUndefined();
    });
  });
});
