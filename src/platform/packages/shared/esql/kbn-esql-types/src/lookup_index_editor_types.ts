/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Context passed to the `EDIT_LOOKUP_INDEX_CONTENT_TRIGGER_ID` trigger to open the lookup index editor. */
export interface EditLookupIndexContentContext {
  indexName?: string;
  doesIndexExist: boolean;
  canEditIndex: boolean;
  triggerSource: string;
  onClose?: (result: {
    indexName: string | null;
    /** Indicates if the index was created */
    indexCreatedDuringFlyout: boolean;
    /** Indicates if new fields have been added to the index */
    indexHasNewFields: boolean;
  }) => void;
  onOpenIndexInDiscover?: (indexName: string, esqlQuery: string) => Promise<void>;
}
