/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect } from 'react';

import type { EntryFieldError } from './reducer';

/** Reports to the builder whether the entry has an error, which holds the save of the form. An entry without an id has no place to report. */
export const useReportEntryError = ({
  entryId,
  hasError,
  setErrorsExist,
}: {
  entryId: string | undefined;
  hasError: boolean;
  setErrorsExist?: (arg: EntryFieldError) => void;
}): void => {
  useEffect(() => {
    if (entryId != null) {
      setErrorsExist?.({ [entryId]: hasError });
    }
  }, [entryId, hasError, setErrorsExist]);
};
