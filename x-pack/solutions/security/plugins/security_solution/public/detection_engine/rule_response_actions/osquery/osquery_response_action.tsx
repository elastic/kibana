/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiCode, EuiEmptyPrompt } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { useIsMounted } from '@kbn/securitysolution-hook-utils';
import { ProductFeatureKey } from '@kbn/security-solution-features/keys';
import { useUpsellingComponent } from '../../../common/hooks/use_upselling';
import { ResponseActionFormField } from './osquery_response_action_form_field';
import type { ArrayItem } from '../../../shared_imports';
import { UseField, useFormContext } from '../../../shared_imports';
import { useKibana } from '../../../common/lib/kibana';
import { NOT_AVAILABLE, PERMISSION_DENIED, SHORT_EMPTY_TITLE } from './translations';

interface OsqueryResponseActionProps {
  item: ArrayItem;
  /**
   * Whether the card may read its saved values from the form, see `useReadDefaultValueOnForm`. Only
   * the value of the first render is used.
   */
  readDefaultValueOnForm: boolean;
}

const GhostFormField = () => <></>;

// The card's saved params, read while it is at its original path: its field may mount only after
// it moved. Given as the field config default, because a `defaultValue` prop is written into the
// form default value.
const useSavedParamsConfig = (path: string, readDefaultValueOnForm: boolean) => {
  const { getFieldDefaultValue } = useFormContext();
  const [config] = useState(() => ({
    defaultValue: readDefaultValueOnForm ? getFieldDefaultValue(`${path}.params`) : undefined,
  }));

  return config;
};

export const OsqueryResponseAction = React.memo((props: OsqueryResponseActionProps) => {
  const { osquery, application } = useKibana().services;
  const isMounted = useIsMounted();
  const paramsConfig = useSavedParamsConfig(props.item.path, props.readDefaultValueOnForm);

  // serverless component that is returned when users do not have Endpoint.Complete tier
  const UpsellingComponent = useUpsellingComponent(
    ProductFeatureKey.osqueryAutomatedResponseActions
  );

  if (osquery) {
    const { disabled, permissionDenied } = osquery.fetchInstallationStatus();
    const { OsqueryIcon } = osquery;
    const disabledOsqueryPermission = !(
      application?.capabilities?.osquery?.writeLiveQueries ||
      (application?.capabilities?.osquery?.runSavedQueries &&
        (application?.capabilities?.osquery?.readSavedQueries ||
          application?.capabilities?.osquery?.readPacks))
    );

    if (UpsellingComponent) {
      return <UpsellingComponent />;
    }

    if (permissionDenied || disabledOsqueryPermission) {
      return (
        <>
          <UseField
            path={`${props.item.path}.params`}
            component={GhostFormField}
            config={paramsConfig}
            readDefaultValueOnForm={false}
          />
          <EuiEmptyPrompt
            title={<h2>{PERMISSION_DENIED}</h2>}
            titleSize="xs"
            iconType={OsqueryIcon}
            body={
              <p>
                <FormattedMessage
                  id="xpack.securitySolution.osquery.action.missingPrivileges"
                  defaultMessage="To access this page, ask your administrator for {osquery} Kibana privileges."
                  values={{
                    osquery: <EuiCode>{'osquery'}</EuiCode>,
                  }}
                />
              </p>
            }
          />
        </>
      );
    }

    if (disabled) {
      return (
        <>
          <UseField
            path={`${props.item.path}.params`}
            component={GhostFormField}
            config={paramsConfig}
            readDefaultValueOnForm={false}
          />
          <EuiEmptyPrompt
            iconType={OsqueryIcon}
            title={<h2>{SHORT_EMPTY_TITLE}</h2>}
            titleSize="xs"
            body={<p>{NOT_AVAILABLE}</p>}
          />
        </>
      );
    }

    if (isMounted()) {
      return (
        <UseField
          path={`${props.item.path}.params`}
          component={ResponseActionFormField}
          config={paramsConfig}
          readDefaultValueOnForm={false}
        />
      );
    }
  }

  return null;
});
OsqueryResponseAction.displayName = 'OsqueryResponseAction';
