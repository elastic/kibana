/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import { ConfigFields } from './config_fields';
import type { ArrayItem } from '../../../shared_imports';
import { CommentField } from './comment_field';
import type { ActionTypeFieldRenderProps } from './action_type_field';
import { ActionTypeField } from './action_type_field';
import { EndpointActionCallout } from './callout';

export interface EndpointCardRenderProps {
  /** Whether the user lacks the privileges for the selected command */
  editDisabled: boolean;
  children: React.ReactNode;
}

interface EndpointResponseActionProps {
  item: ArrayItem;
  /** Whether the fields may read the saved values of the form, see `useReadDefaultValueOnForm`. */
  readDefaultValueOnForm: boolean;
  /**
   * Wraps the fields in the card. The card needs the permissions of the selected command, which are
   * only known inside the command field, see `ActionTypeField`.
   */
  renderCard: (props: EndpointCardRenderProps) => React.ReactNode;
}

export const EndpointResponseAction = React.memo(
  ({ item, readDefaultValueOnForm, renderCard }: EndpointResponseActionProps) => {
    const paramsPath = `${item.path}.params`;

    // Stable, so the memoized ActionTypeField can skip renders when nothing it uses has changed
    const renderFields = useCallback(
      ({ command, editDisabled, select }: ActionTypeFieldRenderProps) =>
        renderCard({
          editDisabled,
          children: (
            <>
              {select}

              <EndpointActionCallout command={command} editDisabled={editDisabled} />

              <ConfigFields
                basePath={paramsPath}
                command={command}
                disabled={editDisabled}
                readDefaultValueOnForm={readDefaultValueOnForm}
              />

              <CommentField
                basePath={paramsPath}
                disabled={editDisabled}
                readDefaultValueOnForm={readDefaultValueOnForm}
              />
            </>
          ),
        }),
      [paramsPath, readDefaultValueOnForm, renderCard]
    );

    return (
      <ActionTypeField basePath={paramsPath} readDefaultValueOnForm={readDefaultValueOnForm}>
        {renderFields}
      </ActionTypeField>
    );
  }
);
EndpointResponseAction.displayName = 'EndpointResponseAction';
