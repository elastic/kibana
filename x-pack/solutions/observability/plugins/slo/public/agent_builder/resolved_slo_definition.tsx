/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSkeletonText, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { CreateSLOInput } from '@kbn/slo-schema';
import { KbnWarningCallout } from '@kbn/ui-callout';
import React, { type ReactNode } from 'react';
import type { SloDefinitionAttachment } from '../../common/agent_builder/slo_definition_attachment';
import { useFetchSloDetails } from '../hooks/use_fetch_slo_details';
import { mergeWithExistingSlo } from './merge_with_existing_slo';

interface Props {
  attachment: SloDefinitionAttachment;
  children: (definition: CreateSLOInput) => ReactNode;
}

/** Renders its children with the definition that saving the attachment results in. */
export function ResolvedSloDefinition({ attachment, children }: Props) {
  const { definition, sloId } = attachment.data;
  const {
    data: existingSlo,
    isInitialLoading,
    isError,
  } = useFetchSloDetails({
    sloId: sloId ?? attachment.origin,
  });

  if (isInitialLoading) {
    return <EuiSkeletonText lines={5} data-test-subj="sloDefinitionLoading" />;
  }

  return (
    <>
      {isError && (
        <>
          <KbnWarningCallout
            announceOnMount
            size="s"
            data-test-subj="sloDefinitionExistingSloError"
            title={i18n.translate('xpack.slo.agentBuilder.sloDefinition.existingSloError', {
              defaultMessage:
                'Unable to load the existing SLO. Values this proposal does not change are not shown.',
            })}
          />
          <EuiSpacer size="m" />
        </>
      )}
      {children(existingSlo ? mergeWithExistingSlo(definition, existingSlo) : definition)}
    </>
  );
}
