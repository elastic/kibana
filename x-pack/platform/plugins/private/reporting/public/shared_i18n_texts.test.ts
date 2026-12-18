/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sharedI18nTexts } from './shared_i18n_texts';

describe('sharedI18nTexts', () => {
  describe('notRetriedError', () => {
    it('explains that a report was not retried when the browser closed unexpectedly', () => {
      expect(
        sharedI18nTexts.notRetriedError({
          errorCode: 'browser_unexpectedly_closed_error',
          attempts: 1,
          maxAttempts: 3,
        })
      ).toMatchInlineSnapshot(
        `"Can't generate this report because the browser closed unexpectedly. Try reducing the amount of data in the report. The report was not retried automatically because it would likely fail again."`
      );
    });

    it('explains that a report was not retried when the PDF worker ran out of memory', () => {
      expect(
        sharedI18nTexts.notRetriedError({
          errorCode: 'pdf_worker_out_of_memory_error',
          attempts: 2,
          maxAttempts: 3,
        })
      ).toMatchInlineSnapshot(
        `"Can't generate a PDF due to insufficient memory. Try making a smaller PDF and retrying this report. The report was not retried automatically because it would likely fail again."`
      );
    });

    it.each([
      ['used all of its attempts', { attempts: 3, maxAttempts: 3 }],
      ['has a single attempt', { attempts: 1, maxAttempts: 1 }],
      ['has no attempt count', {}],
    ])('does not say that a report was not retried when it %s', (_name, attempts) => {
      expect(
        sharedI18nTexts.notRetriedError({
          errorCode: 'browser_unexpectedly_closed_error',
          ...attempts,
        })
      ).toMatchInlineSnapshot(
        `"Can't generate this report because the browser closed unexpectedly. Try reducing the amount of data in the report."`
      );
    });

    it('explains after which attempt a report was not retried when Kibana stopped unexpectedly', () => {
      expect(
        sharedI18nTexts.notRetriedError({
          errorCode: 'kibana_stopped_unexpectedly_error',
          attempts: 2,
          maxAttempts: 3,
        })
      ).toMatchInlineSnapshot(
        `"Can't generate this report because Kibana stopped unexpectedly while generating it. Try reducing the amount of data in the report. The report was not retried after attempt 2 of 3 because it would likely fail again."`
      );
    });

    it('does not say that a report was not retried when Kibana stopped during its last attempt', () => {
      expect(
        sharedI18nTexts.notRetriedError({
          errorCode: 'kibana_stopped_unexpectedly_error',
          attempts: 3,
          maxAttempts: 3,
        })
      ).toMatchInlineSnapshot(
        `"Can't generate this report because Kibana stopped unexpectedly while generating it. Try reducing the amount of data in the report."`
      );
    });

    it.each([
      ['a retried error', 'browser_screenshot_error'],
      ['no error code', undefined],
    ])('is undefined for %s', (_name, errorCode) => {
      expect(
        sharedI18nTexts.notRetriedError({ errorCode, attempts: 1, maxAttempts: 3 })
      ).toBeUndefined();
    });
  });
});
