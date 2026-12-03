/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */


import { usageCollectionService } from '../../services/kibana_services';
import { logger } from '../../services/logger';
import { reportPanelsRemoved } from './report_panels_removed';

describe('reportPanelsRemoved', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reports one counter event per removed panel', () => {
    reportPanelsRemoved(['lens', 'search', 'lens']);

    expect(usageCollectionService?.reportUiCounter).toHaveBeenCalledWith(
      'dashboard',
      'click',
      ['lens:panel_remove', 'search:panel_remove', 'lens:panel_remove']
    );
  });

  it('does not report when no panels were removed', () => {
    reportPanelsRemoved([]);

    expect(usageCollectionService?.reportUiCounter).not.toHaveBeenCalled();
  });

  it('logs a reporting error instead of throwing it', () => {
    const warnSpy = jest.spyOn(logger, 'warn');
    const reportUiCounter = usageCollectionService?.reportUiCounter;
    if (!reportUiCounter) throw new Error('Usage collection service is not initialized');
    jest.mocked(reportUiCounter).mockImplementationOnce(() => {
      throw new Error('Failed to report UI counter');
    });

    expect(() => reportPanelsRemoved(['lens'])).not.toThrow();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Failed to report UI counter'));
  });
});
