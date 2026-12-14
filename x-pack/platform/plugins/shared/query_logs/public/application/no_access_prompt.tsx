/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiPageTemplate } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import type { QueryLogsStatusResponse } from '../../common/types';

type MissingPrivilege = Extract<QueryLogsStatusResponse, { state: 'noAccess' }>['missingPrivilege'];

const readPrivilege = <code>read</code>;
const monitorPrivilege = <code>monitor</code>;
const queryLogIndexPattern = <code>logs-elasticsearch.querylog-*</code>;

export const NoAccessPrompt = ({ missingPrivilege }: { missingPrivilege: MissingPrivilege }) => {
  const missingPrivilegeMessage =
    missingPrivilege === 'read' ? (
      <FormattedMessage
        id="xpack.queryLogs.noAccess.missingReadPrivilege"
        defaultMessage="Missing Elasticsearch index privilege {privilege} on {indexPattern}."
        values={{ privilege: readPrivilege, indexPattern: queryLogIndexPattern }}
      />
    ) : (
      <FormattedMessage
        id="xpack.queryLogs.noAccess.missingMonitorPrivilege"
        defaultMessage="Missing Elasticsearch cluster privilege {privilege}. Kibana needs it to check whether query logging is enabled when no logs are available."
        values={{ privilege: monitorPrivilege }}
      />
    );

  return (
    <EuiPageTemplate.EmptyPrompt
      data-test-subj="queryLogsNoAccessPrompt"
      iconType="lock"
      color="plain"
      layout="vertical"
      title={
        <h2>
          <FormattedMessage
            id="xpack.queryLogs.noAccess.title"
            defaultMessage="Contact your administrator for access"
          />
        </h2>
      }
      body={
        <>
          <p>
            <FormattedMessage
              id="xpack.queryLogs.noAccess.description"
              defaultMessage="To view query logs, you need additional privileges."
            />
          </p>
          <p>{missingPrivilegeMessage}</p>
        </>
      }
    />
  );
};
