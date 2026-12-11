/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useState } from 'react';
import { EuiButtonEmpty, EuiCodeBlock, EuiPopover } from '@elastic/eui';
import { SavedObjectNotFound } from '@kbn/kibana-utils-common';
import { getDataSourceNotFoundMessage } from './data_source_not_found_message';
import { VIEW_DETAILS_LABEL } from '../panel_message';
import type { PanelMessageMapper } from './types';

const DATA_VIEW_SAVED_OBJECT_TYPE = 'index-pattern';

/** A `SavedObjectNotFound` reports several missing data views as one ID; the IDs are joined by ',' */
const ID_SEPARATOR = ', ';

/** A "View details" link that reveals the full error in a popover */
const ViewDetailsPopover = ({ details }: { readonly details: string }) => {
  const [isOpen, setOpen] = useState(false);
  return (
    <EuiPopover
      aria-label={VIEW_DETAILS_LABEL}
      display="inlineBlock"
      anchorPosition="upCenter"
      isOpen={isOpen}
      closePopover={() => setOpen(false)}
      button={
        <EuiButtonEmpty
          size="s"
          flush="both"
          onClick={() => setOpen((open) => !open)}
          data-test-subj="dataSourceNotFoundMessage-viewDetails"
        >
          {VIEW_DETAILS_LABEL}
        </EuiButtonEmpty>
      }
    >
      <EuiCodeBlock
        language="text"
        paddingSize="s"
        fontSize="s"
        isCopyable
        overflowHeight={300}
        css={{ maxWidth: 600 }}
      >
        {details}
      </EuiCodeBlock>
    </EuiPopover>
  );
};

/** Shows a missing data view as the "Data not found" message */
export const mapMissingDataSource: PanelMessageMapper = (error) => {
  if (!(error instanceof SavedObjectNotFound)) return undefined;
  if (error.savedObjectType !== DATA_VIEW_SAVED_OBJECT_TYPE) return undefined;

  const { savedObjectId } = error;
  const cause = error.cause instanceof Error ? error.cause : error;
  const message = getDataSourceNotFoundMessage(
    savedObjectId ? savedObjectId.split(ID_SEPARATOR) : []
  );
  return {
    ...message,
    body: (
      <>
        {message.body}{' '}
        <ViewDetailsPopover
          details={(cause ? cause.stack : error.stack) ?? `${error.name}: ${error.message}`}
        />
        .
      </>
    ),
  };
};
