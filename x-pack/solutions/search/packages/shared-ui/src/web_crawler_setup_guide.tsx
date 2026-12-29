/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import React from 'react';
import {
  type IconType,
  EuiButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiPanel,
  EuiText,
} from '@elastic/eui';
import { DecorativeHorizontalStepper } from '@kbn/search-connectors/components';
import { SearchEmptyPrompt } from './search_empty_prompt';

interface Props {
  title: string;
  description: string;
  sourceLabel: string;
  dockerLabel: string;
  configureDomainsDescription: string;
  connectDescription: string;
  buttonLabel: string;
  githubIcon: IconType;
  testSubjectPrefix: string;
  formatDeployDescription: (links: { source: ReactNode; docker: ReactNode }) => ReactNode;
}

export const WebCrawlerSetupGuide = ({
  title,
  description,
  sourceLabel,
  dockerLabel,
  configureDomainsDescription,
  connectDescription,
  buttonLabel,
  githubIcon,
  testSubjectPrefix,
  formatDeployDescription,
}: Props) => {
  return (
    <SearchEmptyPrompt
      icon="web"
      title={title}
      description={description}
      body={
        <EuiFlexGroup
          alignItems="stretch"
          justifyContent="center"
          direction="column"
          gutterSize="s"
        >
          <EuiFlexItem>
            <EuiPanel color="subdued">
              <EuiFlexItem grow={false}>
                <DecorativeHorizontalStepper stepCount={3} />
              </EuiFlexItem>
              <EuiFlexGroup>
                <EuiFlexItem>
                  <EuiFlexGroup justifyContent="flexStart" alignItems="center" direction="column">
                    <EuiFlexGroup
                      gutterSize="s"
                      direction="row"
                      alignItems="center"
                      justifyContent="center"
                    >
                      <EuiFlexItem grow={false}>
                        <EuiIcon color="primary" size="l" type="web" aria-hidden />
                      </EuiFlexItem>
                      <EuiFlexItem>
                        <EuiIcon size="m" type="sortRight" aria-hidden />
                      </EuiFlexItem>
                      <EuiFlexItem>
                        <EuiIcon color="primary" size="l" type="rocket" aria-hidden />
                      </EuiFlexItem>
                    </EuiFlexGroup>
                    <EuiFlexItem>
                      <EuiText>
                        <p>
                          {formatDeployDescription({
                            source: (
                              <EuiLink
                                target="_blank"
                                data-test-subj={`${testSubjectPrefix}SourceLink`}
                                href={'https://github.com/elastic/crawler'}
                              >
                                {sourceLabel}
                              </EuiLink>
                            ),
                            docker: (
                              <EuiLink
                                target="_blank"
                                data-test-subj={`${testSubjectPrefix}DockerLink`}
                                href={
                                  'https://github.com/elastic/crawler?tab=readme-ov-file#running-open-crawler-with-docker'
                                }
                              >
                                {dockerLabel}
                              </EuiLink>
                            ),
                          })}
                        </p>
                      </EuiText>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                </EuiFlexItem>
                <EuiFlexItem>
                  <EuiFlexGroup justifyContent="flexStart" alignItems="center" direction="column">
                    <EuiFlexItem grow={false}>
                      <EuiFlexGroup
                        justifyContent="center"
                        alignItems="center"
                        direction="row"
                        gutterSize="s"
                      >
                        <EuiFlexItem grow={false}>
                          <EuiIcon color="primary" size="l" type="globe" aria-hidden />
                        </EuiFlexItem>
                      </EuiFlexGroup>
                    </EuiFlexItem>
                    <EuiFlexItem grow={false}>
                      <EuiText>
                        <p>{configureDomainsDescription}</p>
                      </EuiText>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                </EuiFlexItem>

                <EuiFlexItem>
                  <EuiFlexGroup justifyContent="flexStart" alignItems="center" direction="column">
                    <EuiFlexItem grow={false}>
                      <EuiFlexGroup
                        gutterSize="s"
                        direction="row"
                        alignItems="center"
                        justifyContent="center"
                      >
                        <EuiFlexItem>
                          <EuiIcon color="primary" size="l" type="globe" aria-hidden />
                        </EuiFlexItem>
                        <EuiFlexItem>
                          <EuiIcon size="m" type="sortRight" aria-hidden />
                        </EuiFlexItem>
                        <EuiFlexItem>
                          <EuiIcon color="primary" size="l" type="web" aria-hidden />
                        </EuiFlexItem>
                        <EuiFlexItem>
                          <EuiIcon size="m" type="sortRight" aria-hidden />
                        </EuiFlexItem>
                        <EuiFlexItem>
                          <EuiIcon color="primary" size="l" type="logoElasticsearch" aria-hidden />
                        </EuiFlexItem>
                      </EuiFlexGroup>
                    </EuiFlexItem>
                    <EuiFlexItem>
                      <EuiText>
                        <p>{connectDescription}</p>
                      </EuiText>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                </EuiFlexItem>
              </EuiFlexGroup>
            </EuiPanel>
          </EuiFlexItem>
        </EuiFlexGroup>
      }
      actions={
        <>
          <EuiFlexItem>
            <EuiButton
              data-test-subj={`${testSubjectPrefix}CreateSelfManagedConnectorButton`}
              fill
              iconType={githubIcon}
              href={'https://github.com/elastic/crawler'}
              target="_blank"
            >
              {buttonLabel}
            </EuiButton>
          </EuiFlexItem>
        </>
      }
    />
  );
};
