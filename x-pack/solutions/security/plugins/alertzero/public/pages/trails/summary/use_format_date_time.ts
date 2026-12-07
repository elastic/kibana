/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { i18n } from '@kbn/i18n';
import { useKibanaTimeZone } from '../../../hooks/use_kibana_time_zone';

/** Formats a date and time in the Kibana time zone; a value that is no date is returned as it is. */
export const useFormatDateTime = (): ((value: string) => string) => {
  const timeZone = useKibanaTimeZone();

  return useCallback(
    (value: string): string => {
      const time = Date.parse(value);
      if (Number.isNaN(time)) return value;
      try {
        return new Intl.DateTimeFormat(i18n.getLocale(), {
          year: 'numeric',
          month: 'short',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          timeZone,
        }).format(time);
      } catch {
        return value;
      }
    },
    [timeZone]
  );
};
