/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiBasicTable,
  EuiFlexGroup,
  EuiFlexItem,
  EuiText,
  EuiTitle,
  EuiLink,
  EuiSpacer,
  EuiButtonEmpty,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { i18n } from '@kbn/i18n';

import type { PackageInfo } from '../../../../types';
import {
  dataStreamUsesOtelInput,
  getComponentTemplateNameForDatastream,
  getNormalizedDataStreams,
} from '../../../../../../../common/services';
import { ExperimentalFeaturesService } from '../../../../services';
import { useGetComponentTemplateQuery, useStartServices } from '../../../../hooks';

import { usePackagePolicyEditorPageUrl } from './datastream_hooks';

export interface PackagePolicyEditorDatastreamMappingsProps {
  packageInfo: PackageInfo;
  packageInputStream: {
    id?: string;
    data_stream: { dataset: string; type: string };
  };
  customDataset?: string;
}

/**
 * OTel data streams have their own index and component templates, named with the `.otel` suffix,
 * so they don't share templates with an ECS data stream of the same type and dataset.
 */
function useIsOtelDataStream(
  packageInfo: PackageInfo,
  dataStream: { dataset: string; type: string }
) {
  const { enableOtelIntegrations } = ExperimentalFeaturesService.get();

  return useMemo(() => {
    if (!enableOtelIntegrations) return false;
    const registryDataStream = getNormalizedDataStreams(packageInfo, dataStream.dataset).find(
      (ds) => ds.type === dataStream.type && ds.dataset === dataStream.dataset
    );
    return !!registryDataStream && dataStreamUsesOtelInput(packageInfo, registryDataStream);
  }, [enableOtelIntegrations, packageInfo, dataStream.dataset, dataStream.type]);
}

function useComponentTemplates(
  packageInfo: PackageInfo,
  dataStream: { dataset: string; type: string }
) {
  const isOtelInputType = useIsOtelDataStream(packageInfo, dataStream);
  const customComponentTemplateRes = useGetComponentTemplateQuery(
    getComponentTemplateNameForDatastream(dataStream, '@custom', isOtelInputType)
  );

  const hasCustom = !!customComponentTemplateRes.data;

  const componentTemplateItems = useMemo(() => {
    return [
      {
        templateName: getComponentTemplateNameForDatastream(
          dataStream,
          '@package',
          isOtelInputType
        ),
        canEdit: false,
      },
      ...(hasCustom
        ? [
            {
              templateName: getComponentTemplateNameForDatastream(
                dataStream,
                '@custom',
                isOtelInputType
              ),
              canEdit: true,
            },
          ]
        : []),
    ];
  }, [dataStream, hasCustom, isOtelInputType]);

  return {
    isLoading: customComponentTemplateRes.isLoading,
    hasCustom,
    isOtelInputType,
    componentTemplateItems,
  };
}

export const PackagePolicyEditorDatastreamMappings: React.FunctionComponent<
  PackagePolicyEditorDatastreamMappingsProps
> = ({ packageInputStream, packageInfo, customDataset }) => {
  const dataStream = customDataset
    ? { ...packageInputStream.data_stream, dataset: customDataset }
    : packageInputStream.data_stream;
  const pageUrl = usePackagePolicyEditorPageUrl(packageInputStream.id);

  const { application, docLinks } = useStartServices();
  const { componentTemplateItems, hasCustom, isLoading, isOtelInputType } = useComponentTemplates(
    packageInfo,
    dataStream
  );

  return (
    <EuiFlexGroup direction="column" gutterSize="xs" alignItems="flexStart">
      <EuiFlexItem grow={false}>
        <EuiTitle size="xxxs">
          <h5>
            <FormattedMessage
              id="xpack.fleet.packagePolicyEditor.datastreamMappings.title"
              defaultMessage="Mappings"
            />
          </h5>
        </EuiTitle>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiText color="subdued" size="xs">
          <FormattedMessage
            id="xpack.fleet.packagePolicyEditor.datastreamMappings.description"
            defaultMessage="Mapping is the process of defining how a document, and the fields it contains, are stored and indexed. If you are adding new fields through custom ingest pipeline, we recommend addition of a mapping for those in the component template. {learnMoreLink}"
            values={{
              learnMoreLink: (
                <EuiLink href={docLinks.links.fleet.datastreams} external={true} target="_blank">
                  <FormattedMessage
                    id="xpack.fleet.packagePolicyEditor.datastreamMappings.learnMoreLink"
                    defaultMessage="Learn more"
                  />
                </EuiLink>
              ),
            }}
          />
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiBasicTable
          tableCaption={i18n.translate(
            'xpack.fleet.packagePolicyEditor.datastreamMappings.tableCaption',
            {
              defaultMessage: 'Component template mappings',
            }
          )}
          items={componentTemplateItems}
          columns={[
            {
              field: 'templateName',
              name: '',
            },
            {
              width: '60px',
              actions: [
                {
                  icon: 'pencil',
                  type: 'icon',
                  description: i18n.translate(
                    'xpack.fleet.packagePolicyEditor.datastreamMappings.editBtn',
                    {
                      defaultMessage: 'Edit mappings',
                    }
                  ),
                  'data-test-subj': 'datastreamEditMappingsBtn',
                  name: 'edit',
                  isPrimary: true,
                  onClick: async (el) => {
                    const url = application.getUrlForApp('management', {
                      path: `/data/index_management/edit_component_template/${el.templateName}`,
                    });

                    application.navigateToUrl(`${url}?step=mappings&redirect_path=${pageUrl}`);
                  },
                  available: ({ canEdit }) => !!canEdit,
                },
                {
                  icon: 'inspect',
                  type: 'icon',
                  description: i18n.translate(
                    'xpack.fleet.packagePolicyEditor.datastreamMappings.inspectBtn',
                    {
                      defaultMessage: 'Inspect mappings',
                    }
                  ),
                  name: 'inspect',
                  'data-test-subj': 'datastreamInspectMappingsBtn',
                  isPrimary: true,
                  onClick: async (el) => {
                    const url = application.getUrlForApp('management', {
                      path: `/data/index_management/component_templates/${el.templateName}`,
                    });

                    application.navigateToUrl(`${url}?redirect_path=${pageUrl}`);
                  },
                },
              ],
            },
          ]}
        />
      </EuiFlexItem>
      {!isLoading && !hasCustom && (
        <EuiFlexItem grow={false}>
          <EuiSpacer size="xs" />
          <EuiButtonEmpty
            size="xs"
            flush="left"
            iconType="plusCircle"
            data-test-subj="datastreamAddCustomComponentTemplateBtn"
            onClick={async () => {
              const url = application.getUrlForApp('management', {
                path: `/data/index_management/create_component_template`,
              });
              const name = getComponentTemplateNameForDatastream(
                dataStream,
                '@custom',
                isOtelInputType
              );

              application.navigateToUrl(
                `${url}?name=${name}&step=mappings&redirect_path=${pageUrl}`
              );
            }}
          >
            <FormattedMessage
              id="xpack.fleet.packagePolicyEditor.datastreamMappings.addCustomButn"
              defaultMessage="Add custom mappings"
            />
          </EuiButtonEmpty>
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
  );
};
