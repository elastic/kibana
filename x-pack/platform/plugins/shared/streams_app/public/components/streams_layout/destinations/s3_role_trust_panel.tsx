/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiButtonIcon,
  EuiCode,
  EuiCodeBlock,
  EuiCopy,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { S3RoleTrustResponse } from '@kbn/streams-plugin/common';
import { parseS3RoleArn } from './s3_destination_models';

const COPY_LABEL = i18n.translate('xpack.streams.destinations.s3RoleTrust.copyAriaLabel', {
  defaultMessage: 'Copy',
});

const NOT_CONFIGURED = i18n.translate('xpack.streams.destinations.s3RoleTrust.notConfigured', {
  defaultMessage: 'Not configured',
});

const TrustValue = ({ value }: { value: string }) => (
  <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap>
    <EuiFlexItem grow={false}>
      <EuiCode transparentBackground>{value}</EuiCode>
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiCopy textToCopy={value}>
        {(copy) => (
          <EuiToolTip content={COPY_LABEL} disableScreenReaderOutput>
            <EuiButtonIcon iconType="copy" size="xs" aria-label={COPY_LABEL} onClick={copy} />
          </EuiToolTip>
        )}
      </EuiCopy>
    </EuiFlexItem>
  </EuiFlexGroup>
);

/** An IAM trust policy for the role, in the form the AWS console accepts. */
const getTrustPolicy = ({
  issuer,
  audience,
  subject,
  partition,
  accountId,
}: Required<S3RoleTrustResponse> & { partition: string; accountId: string }): string => {
  const provider = issuer.replace(/^https:\/\//, '');
  return JSON.stringify(
    {
      Version: '2012-10-17',
      Statement: [
        {
          Effect: 'Allow',
          Principal: { Federated: `arn:${partition}:iam::${accountId}:oidc-provider/${provider}` },
          Action: 'sts:AssumeRoleWithWebIdentity',
          Condition: {
            StringEquals: { [`${provider}:aud`]: audience, [`${provider}:sub`]: subject },
          },
        },
      ],
    },
    null,
    2
  );
};

interface S3RoleTrustPanelProps {
  trust: S3RoleTrustResponse;
  roleArn: string;
}

/** What the AWS admin sets up so the role can be assumed. Demo quality until the real UX exists. */
export const S3RoleTrustPanel = ({ trust, roleArn }: S3RoleTrustPanelProps) => {
  const { issuer, audience, subject } = trust;
  const role = parseS3RoleArn(roleArn);
  return (
    <EuiPanel hasBorder paddingSize="m" data-test-subj="streamsCreateDestinationS3RoleTrust">
      <EuiTitle size="xxs">
        <h4>
          {i18n.translate('xpack.streams.destinations.s3RoleTrust.title', {
            defaultMessage: 'Role trust',
          })}
        </h4>
      </EuiTitle>
      <EuiText size="xs" color="subdued">
        {i18n.translate('xpack.streams.destinations.s3RoleTrust.description', {
          defaultMessage:
            'The role has to trust the Workload Identity Issuer as an OIDC identity provider, for this audience and subject, and allow s3:PutObject on the bucket and prefix.',
        })}
      </EuiText>
      <EuiSpacer size="s" />
      <EuiDescriptionList
        compressed
        listItems={[
          {
            title: i18n.translate('xpack.streams.destinations.s3RoleTrust.issuerLabel', {
              defaultMessage: 'Identity provider URL',
            }),
            description: issuer ? <TrustValue value={issuer} /> : NOT_CONFIGURED,
          },
          {
            title: i18n.translate('xpack.streams.destinations.s3RoleTrust.audienceLabel', {
              defaultMessage: 'Audience',
            }),
            description: <TrustValue value={audience} />,
          },
          {
            title: i18n.translate('xpack.streams.destinations.s3RoleTrust.subjectLabel', {
              defaultMessage: 'Subject',
            }),
            description: <TrustValue value={subject} />,
          },
        ]}
      />
      {issuer && role && (
        <>
          <EuiSpacer size="s" />
          <EuiCodeBlock
            language="json"
            fontSize="s"
            paddingSize="s"
            isCopyable
            data-test-subj="streamsCreateDestinationS3TrustPolicy"
          >
            {getTrustPolicy({ issuer, audience, subject, ...role })}
          </EuiCodeBlock>
        </>
      )}
    </EuiPanel>
  );
};
