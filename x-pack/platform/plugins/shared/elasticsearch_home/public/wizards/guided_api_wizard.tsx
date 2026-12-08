/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiAccordion,
  EuiBadge,
  EuiButton,
  EuiButtonGroup,
  EuiCodeBlock,
  EuiCopy,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiLink,
  EuiPanel,
  EuiPopover,
  EuiSpacer,
  EuiSuperSelect,
  EuiTab,
  EuiTabbedContent,
  EuiTabs,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import type { EuiSuperSelectOption, EuiTabbedContentTab } from '@elastic/eui';
import { css } from '@emotion/react';
import { openWiredConnectionDetails } from '@kbn/cloud/connection_details';
import { getAgentIcon } from '@kbn/custom-icons';
import { i18n } from '@kbn/i18n';
import {
  INDEX_MANAGEMENT_LOCATOR_ID,
  type IndexManagementLocatorParams,
} from '@kbn/index-management-shared-types';
import { GUIDED_API_INGEST_PATH, HOME_PATHS } from '../../common/constants';
import type { GuidedApiExampleId } from '../../common/guided_api_examples';
import { useHomeServices, useTelemetryId } from '../context';
import { useHomeAppHref } from '../hooks/use_home_app_href';
import {
  DENSE_INDEX_NAME,
  GENERATE_EMBEDDINGS_API,
  GENERATE_EMBEDDINGS_CODE,
  GUIDED_API_DOCUMENTATION,
  SEMANTIC_INDEX_NAME,
  STORE_EMBEDDINGS_API,
  STORE_EMBEDDINGS_CODE,
  fillSnippet,
  type CodeLanguage,
  type InstallLanguage,
} from './guided_api_content';
import { GUIDED_API_WIZARD_TITLE } from './translations';
import { useSnippetElasticsearchUrl } from './use_snippet_elasticsearch_url';
import { WizardPage } from './wizard_page';
import type { WizardStep } from './wizard_page';
import { WizardStepPlaceholder } from './wizard_step_placeholder';

type AddDataMethod = 'generate' | 'store' | 'upload';
type SnippetView = 'api' | 'code';

const codeLanguagePicker = css({
  inlineSize: 168,
});

const LanguageIcon = ({ icon }: { icon: string }) => {
  const { colorMode } = useEuiTheme();

  return <EuiIcon type={getAgentIcon(icon, colorMode === 'DARK')} size="m" aria-hidden={true} />;
};

/** Install-command tab. `icon` is for the code example picker and is not a tab prop. */
interface LanguageTab extends EuiTabbedContentTab {
  id: InstallLanguage;
  icon: string;
}

const installCommand = (syntax: 'bash' | 'xml', command: string) => {
  return (
    <>
      <EuiSpacer size="s" />
      <EuiCodeBlock
        language={syntax}
        fontSize="m"
        paddingSize="m"
        isCopyable
        data-test-subj="elasticsearchHomeGuidedApiInstallCommand"
      >
        {command}
      </EuiCodeBlock>
    </>
  );
};

const LANGUAGES_TABS: LanguageTab[] = [
  {
    id: 'python',
    icon: 'python',
    prepend: <LanguageIcon icon="python" />,
    name: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.language.pythonLabel', {
      defaultMessage: 'Python',
    }),
    'data-test-subj': 'elasticsearchHomeGuidedApiLanguageTab-python',
    content: installCommand('bash', 'python -m pip install elasticsearch'),
  },
  {
    id: 'javascript',
    icon: 'nodejs',
    prepend: <LanguageIcon icon="nodejs" />,
    name: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.language.nodejsLabel', {
      defaultMessage: 'Node.js',
    }),
    'data-test-subj': 'elasticsearchHomeGuidedApiLanguageTab-javascript',
    content: installCommand('bash', 'npm install @elastic/elasticsearch'),
  },
  {
    id: 'java',
    icon: 'java',
    prepend: <LanguageIcon icon="java" />,
    name: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.language.javaLabel', {
      defaultMessage: 'Java',
    }),
    'data-test-subj': 'elasticsearchHomeGuidedApiLanguageTab-java',
    content: installCommand(
      'xml',
      `<dependency>
  <groupId>co.elastic.clients</groupId>
  <artifactId>elasticsearch-java</artifactId>
</dependency>`
    ),
  },
  {
    id: 'go',
    icon: 'go',
    prepend: <LanguageIcon icon="go" />,
    name: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.language.goLabel', {
      defaultMessage: 'Go',
    }),
    'data-test-subj': 'elasticsearchHomeGuidedApiLanguageTab-go',
    content: installCommand('bash', 'go get github.com/elastic/go-elasticsearch/v9@latest'),
  },
  {
    id: 'dotnet',
    icon: 'dotnet',
    prepend: <LanguageIcon icon="dotnet" />,
    name: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.language.dotnetLabel', {
      defaultMessage: 'C#',
    }),
    'data-test-subj': 'elasticsearchHomeGuidedApiLanguageTab-dotnet',
    content: installCommand('bash', 'dotnet add package Elastic.Clients.Elasticsearch'),
  },
  {
    id: 'php',
    icon: 'php',
    prepend: <LanguageIcon icon="php" />,
    name: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.language.phpLabel', {
      defaultMessage: 'PHP',
    }),
    'data-test-subj': 'elasticsearchHomeGuidedApiLanguageTab-php',
    content: installCommand('bash', 'composer require elasticsearch/elasticsearch'),
  },
  {
    id: 'ruby',
    icon: 'ruby',
    prepend: <LanguageIcon icon="ruby" />,
    name: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.language.rubyLabel', {
      defaultMessage: 'Ruby',
    }),
    'data-test-subj': 'elasticsearchHomeGuidedApiLanguageTab-ruby',
    content: installCommand('bash', 'gem install elasticsearch'),
  },
  {
    id: 'rust',
    icon: 'rust',
    prepend: <LanguageIcon icon="rust" />,
    name: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.language.rustLabel', {
      defaultMessage: 'Rust',
    }),
    'data-test-subj': 'elasticsearchHomeGuidedApiLanguageTab-rust',
    content: installCommand('bash', 'cargo add elasticsearch'),
  },
];

const installTabs: EuiTabbedContentTab[] = LANGUAGES_TABS.map(({ icon, ...tab }) => tab);

const CODE_LANGUAGES = LANGUAGES_TABS.filter(
  (tab): tab is LanguageTab & { id: CodeLanguage } =>
    tab.id === 'python' || tab.id === 'javascript' || tab.id === 'java'
);

const InstallClient = () => {
  const { docLinks } = useHomeServices();
  const getTelemetryId = useTelemetryId();

  return (
    <EuiAccordion
      id="elasticsearchHomeGuidedApiInstallClient"
      arrowDisplay="left"
      buttonContent={
        <EuiTitle size="xxs">
          <h4>
            {i18n.translate('xpack.elasticsearchHome.guidedApiWizard.installClientButtonLabel', {
              defaultMessage: 'Install the Elasticsearch client library',
            })}
          </h4>
        </EuiTitle>
      }
      data-test-subj="elasticsearchHomeGuidedApiInstallClient"
    >
      <EuiSpacer size="s" />
      <EuiPanel hasBorder={false} paddingSize="l" style={{ paddingTop: '0px' }}>
        <EuiTabbedContent size="s" tabs={installTabs} initialSelectedTab={installTabs[0]} />
      </EuiPanel>
      <EuiSpacer size="s" />
      <EuiLink
        href={docLinks.links.enterpriseSearch.languageClients}
        target="_blank"
        external
        data-telemetry-id={getTelemetryId('guidedApi-clientLibraries')}
      >
        {i18n.translate('xpack.elasticsearchHome.guidedApiWizard.clientLibrariesLinkText', {
          defaultMessage: 'Elasticsearch client libraries',
        })}
      </EuiLink>
    </EuiAccordion>
  );
};

const HelpPills = () => {
  const getTelemetryId = useTelemetryId();
  const [openId, setOpenId] = useState<string | null>(null);
  const pills = [
    {
      id: 'semanticSearch',
      label: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.semanticSearchPillLabel', {
        defaultMessage: 'What is semantic search?',
      }),
      content: i18n.translate(
        'xpack.elasticsearchHome.guidedApiWizard.semanticSearchPillDescription',
        {
          defaultMessage:
            'You query your data by asking a question in plain language. Results are ranked by meaning, not just matching words.',
        }
      ),
    },
    {
      id: 'hybridSearch',
      label: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.hybridSearchPillLabel', {
        defaultMessage: 'What is hybrid search?',
      }),
      content: i18n.translate(
        'xpack.elasticsearchHome.guidedApiWizard.hybridSearchPillDescription',
        {
          defaultMessage:
            'Combine semantic and keyword search in a single query to get the precision of exact matches with the relevance of meaning-based search.',
        }
      ),
    },
  ];

  return (
    <EuiFlexGroup
      gutterSize="s"
      responsive={false}
      wrap
      data-test-subj="elasticsearchHomeGuidedApiPills"
    >
      {pills.map((pill) => (
        <EuiFlexItem grow={false} key={pill.id}>
          <EuiPopover
            button={
              <EuiBadge
                color="hollow"
                iconType={openId === pill.id ? 'cross' : 'plus'}
                iconSide="left"
                onClick={() => setOpenId((current) => (current === pill.id ? null : pill.id))}
                onClickAriaLabel={i18n.translate(
                  'xpack.elasticsearchHome.guidedApiWizard.pillToggleAriaLabel',
                  {
                    defaultMessage: 'Show more about {label}',
                    values: { label: pill.label },
                  }
                )}
                data-test-subj={`elasticsearchHomeGuidedApiPill-${pill.id}`}
                data-telemetry-id={getTelemetryId(`guidedApi-pill-${pill.id}`)}
              >
                {pill.label}
              </EuiBadge>
            }
            isOpen={openId === pill.id}
            closePopover={() => setOpenId(null)}
            panelPaddingSize="m"
            anchorPosition="downLeft"
            aria-label={pill.label}
          >
            <EuiText size="s">
              <p>{pill.content}</p>
            </EuiText>
          </EuiPopover>
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );
};

const CodeExample = ({
  description,
  code,
  api,
  elasticsearchUrl,
  isRunning,
  onRun,
}: {
  description: string;
  code: Record<CodeLanguage, string>;
  api: string;
  elasticsearchUrl: string;
  isRunning: boolean;
  onRun: () => void;
}) => {
  const getTelemetryId = useTelemetryId();
  const [view, setView] = useState<SnippetView>('api');
  const [language, setLanguage] = useState<CodeLanguage>('python');
  const rendered =
    view === 'api'
      ? fillSnippet(api, elasticsearchUrl)
      : fillSnippet(code[language], elasticsearchUrl);
  const languageOptions: Array<EuiSuperSelectOption<CodeLanguage>> = CODE_LANGUAGES.map(
    (choice) => ({
      value: choice.id,
      inputDisplay: (
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <LanguageIcon icon={choice.icon} />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>{choice.name}</EuiFlexItem>
        </EuiFlexGroup>
      ),
      dropdownDisplay: choice.name,
      'data-test-subj': `elasticsearchHomeGuidedApiCodeLanguageOption-${choice.id}`,
    })
  );

  const runLabel = i18n.translate('xpack.elasticsearchHome.guidedApiWizard.runButtonLabel', {
    defaultMessage: 'Run',
  });
  const copyLabel = i18n.translate('xpack.elasticsearchHome.guidedApiWizard.copyCodeButtonLabel', {
    defaultMessage: 'Copy',
  });

  return (
    <>
      <EuiText size="s">
        <p>{description}</p>
      </EuiText>
      <EuiSpacer size="m" />
      <EuiPanel hasBorder paddingSize="none">
        <EuiPanel paddingSize="s" hasShadow={false} color="transparent" hasBorder={false}>
          <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButtonGroup
                legend={i18n.translate(
                  'xpack.elasticsearchHome.guidedApiWizard.snippetViewLegend',
                  { defaultMessage: 'Choose API or client code' }
                )}
                options={[
                  {
                    id: 'api',
                    label: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.apiViewLabel', {
                      defaultMessage: 'API',
                    }),
                  },
                  {
                    id: 'code',
                    label: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.codeViewLabel', {
                      defaultMessage: 'Code',
                    }),
                  },
                ]}
                idSelected={view}
                onChange={(id) => {
                  if (id === 'api' || id === 'code') {
                    setView(id);
                  }
                }}
                buttonSize="s"
                color="text"
                data-test-subj="elasticsearchHomeGuidedApiSnippetView"
              />
            </EuiFlexItem>
            {view === 'code' && (
              <EuiFlexItem grow={false}>
                <div css={codeLanguagePicker}>
                  <EuiSuperSelect
                    compressed
                    fullWidth
                    options={languageOptions}
                    valueOfSelected={language}
                    onChange={setLanguage}
                    aria-label={i18n.translate(
                      'xpack.elasticsearchHome.guidedApiWizard.codeLanguageAriaLabel',
                      { defaultMessage: 'Programming language for the example' }
                    )}
                    data-test-subj="elasticsearchHomeGuidedApiCodeLanguage"
                  />
                </div>
              </EuiFlexItem>
            )}
            <EuiFlexItem />
            <EuiFlexItem grow={false}>
              <EuiCopy textToCopy={rendered}>
                {(copy) => (
                  <EuiButton
                    size="s"
                    color="text"
                    iconType="copy"
                    iconSide="right"
                    onClick={copy}
                    data-test-subj="elasticsearchHomeGuidedApiCopyCode"
                    data-telemetry-id={getTelemetryId('guidedApi-copyCode')}
                  >
                    {copyLabel}
                  </EuiButton>
                )}
              </EuiCopy>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiPanel>
        <EuiHorizontalRule margin="none" />
        <EuiCodeBlock
          language={view === 'api' ? 'shell' : language === 'javascript' ? 'javascript' : language}
          lineNumbers
          fontSize="m"
          paddingSize="m"
          overflowHeight={320}
          whiteSpace="pre-wrap"
          transparentBackground
          data-test-subj="elasticsearchHomeGuidedApiSnippet"
        >
          {rendered}
        </EuiCodeBlock>
        <EuiHorizontalRule margin="none" />
        <EuiPanel paddingSize="s" hasShadow={false} color="transparent" hasBorder={false}>
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
            <EuiFlexItem grow={false}>
              <EuiButton
                fill
                iconType="play"
                isLoading={isRunning}
                onClick={onRun}
                data-test-subj="elasticsearchHomeGuidedApiRunButton"
                data-telemetry-id={getTelemetryId('guidedApi-run')}
              >
                {runLabel}
              </EuiButton>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                color="text"
                iconType="key"
                onClick={() =>
                  openWiredConnectionDetails({ props: { options: { defaultTabId: 'apiKeys' } } })
                }
                data-test-subj="elasticsearchHomeGuidedApiCreateApiKeyButton"
                data-telemetry-id={getTelemetryId('guidedApi-createApiKey')}
              >
                {i18n.translate('xpack.elasticsearchHome.home.connectionDetails.generateApiKey', {
                  defaultMessage: 'Generate API key',
                })}
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiPanel>
      </EuiPanel>
    </>
  );
};

const UploadFilePrompt = () => {
  const getTelemetryId = useTelemetryId();
  const getAppHref = useHomeAppHref();

  return (
    <EuiPanel color="subdued" hasShadow={false} paddingSize="l">
      <EuiText size="s">
        <p>
          {i18n.translate('xpack.elasticsearchHome.guidedApiWizard.uploadFileDescription', {
            defaultMessage:
              'Upload a CSV, JSON, or log file. Elasticsearch creates an index from it, so you can search without writing a mapping.',
          })}
        </p>
      </EuiText>
      <EuiSpacer size="m" />
      <EuiButton
        href={getAppHref(HOME_PATHS.uploadFile)}
        data-test-subj="elasticsearchHomeGuidedApiUploadFileButton"
        data-telemetry-id={getTelemetryId('guidedApi-uploadFile')}
      >
        {i18n.translate('xpack.elasticsearchHome.guidedApiWizard.uploadFileButtonLabel', {
          defaultMessage: 'Upload a file',
        })}
      </EuiButton>
    </EuiPanel>
  );
};

const AddDataStep = ({
  method,
  onMethodChange,
  elasticsearchUrl,
  isRunning,
  onRun,
}: {
  method: AddDataMethod;
  onMethodChange: (method: AddDataMethod) => void;
  elasticsearchUrl: string;
  isRunning: boolean;
  onRun: () => void;
}) => {
  const getTelemetryId = useTelemetryId();
  const methods: Array<{ id: AddDataMethod; label: string; description: string }> = [
    {
      id: 'generate',
      label: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.generateEmbeddingsTabLabel', {
        defaultMessage: 'Generate embeddings',
      }),
      description: i18n.translate(
        'xpack.elasticsearchHome.guidedApiWizard.generateEmbeddingsDescription',
        {
          defaultMessage:
            'Use the semantic_text field type and automatically generate embeddings from your content.',
        }
      ),
    },
    {
      id: 'store',
      label: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.storeEmbeddingsTabLabel', {
        defaultMessage: 'Store embeddings',
      }),
      description: i18n.translate(
        'xpack.elasticsearchHome.guidedApiWizard.storeEmbeddingsDescription',
        {
          defaultMessage:
            'Store embeddings you have already computed in a dense_vector field, alongside the text they describe.',
        }
      ),
    },
    {
      id: 'upload',
      label: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.uploadFileTabLabel', {
        defaultMessage: 'Upload a file',
      }),
      description: '',
    },
  ];
  const selected = methods.find((item) => item.id === method) ?? methods[0];
  const example =
    method === 'store'
      ? { code: STORE_EMBEDDINGS_CODE, api: STORE_EMBEDDINGS_API }
      : { code: GENERATE_EMBEDDINGS_CODE, api: GENERATE_EMBEDDINGS_API };

  return (
    <>
      <EuiText size="s">
        <p>
          {i18n.translate('xpack.elasticsearchHome.guidedApiWizard.addDataDescription', {
            defaultMessage:
              'Choose how to add vectors, then your data, and review the index. Running the request creates it and loads your data in one go.',
          })}
        </p>
      </EuiText>
      <EuiSpacer size="m" />
      <HelpPills />
      <EuiSpacer size="m" />
      <EuiTabs size="l">
        {methods.map((item) => (
          <EuiTab
            key={item.id}
            isSelected={item.id === method}
            onClick={() => onMethodChange(item.id)}
            data-test-subj={`elasticsearchHomeGuidedApiMethodTab-${item.id}`}
            data-telemetry-id={getTelemetryId(`guidedApi-method-${item.id}`)}
          >
            {item.label}
          </EuiTab>
        ))}
      </EuiTabs>
      <EuiSpacer size="m" />
      {method === 'upload' ? (
        <UploadFilePrompt />
      ) : (
        <CodeExample
          description={selected.description}
          code={example.code}
          api={example.api}
          elasticsearchUrl={elasticsearchUrl}
          isRunning={isRunning}
          onRun={onRun}
        />
      )}
    </>
  );
};

const indexNameForMethod = (method: AddDataMethod): string =>
  method === 'store' ? DENSE_INDEX_NAME : SEMANTIC_INDEX_NAME;

export const GuidedApiWizard = () => {
  const { http, notifications, share } = useHomeServices();
  const getTelemetryId = useTelemetryId();
  const elasticsearchUrl = useSnippetElasticsearchUrl();
  const [method, setMethod] = useState<AddDataMethod>('generate');
  const [isRunning, setIsRunning] = useState(false);
  const [ingestedExample, setIngestedExample] = useState<GuidedApiExampleId | null>(null);

  const runExample = async () => {
    if (method === 'upload' || isRunning) {
      return;
    }
    const example: GuidedApiExampleId = method;
    setIsRunning(true);
    try {
      await http.post(GUIDED_API_INGEST_PATH, { body: JSON.stringify({ example }) });
      setIngestedExample(example);
    } catch (error) {
      const body =
        typeof error === 'object' && error != null && 'body' in error
          ? (error as { body?: { message?: unknown } }).body
          : undefined;
      const message =
        typeof body?.message === 'string'
          ? body.message
          : error instanceof Error
            ? error.message
            : String(error);
      notifications.toasts.addError(new Error(message), {
        title: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.runFailedTitle', {
          defaultMessage: "Couldn't run the example",
        }),
      });
    } finally {
      setIsRunning(false);
    }
  };

  const steps: WizardStep[] = [
    {
      title: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.addDataTitle', {
        defaultMessage: 'Add data',
      }),
      status: ingestedExample == null ? 'current' : 'complete',
      children: (
        <AddDataStep
          method={method}
          onMethodChange={setMethod}
          elasticsearchUrl={elasticsearchUrl}
          isRunning={isRunning}
          onRun={runExample}
        />
      ),
    },
    {
      title: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.searchTitle', {
        defaultMessage: 'Search your data',
      }),
      status: ingestedExample == null ? 'incomplete' : 'current',
      children:
        ingestedExample == null ? (
          <WizardStepPlaceholder
            message={i18n.translate(
              'xpack.elasticsearchHome.guidedApiWizard.searchPlaceholderDescription',
              { defaultMessage: 'Finish ingesting data to see your search options' }
            )}
            data-test-subj="elasticsearchHomeGuidedApiSearchPlaceholder"
          />
        ) : (
          <EuiText size="s" data-test-subj="elasticsearchHomeGuidedApiSearchReady">
            <p>
              {i18n.translate('xpack.elasticsearchHome.guidedApiWizard.searchReadyDescription', {
                defaultMessage: '{indexName} is ready to search.',
                values: { indexName: indexNameForMethod(ingestedExample) },
              })}
            </p>
          </EuiText>
        ),
    },
  ];

  return (
    <WizardPage
      wizardId="guidedApi"
      title={GUIDED_API_WIZARD_TITLE}
      intro={
        <>
          <EuiText color="subdued" grow={false}>
            <p>
              {i18n.translate('xpack.elasticsearchHome.guidedApiWizard.pageDescription', {
                defaultMessage:
                  'Start learning the Elasticsearch API by setting up an index and ingesting content. Then search using the strategies that make sense for your data.',
              })}
            </p>
          </EuiText>
          <EuiSpacer size="l" />
          <InstallClient />
        </>
      }
      documentation={GUIDED_API_DOCUMENTATION}
      steps={steps}
      footerActions={
        <EuiFlexItem grow={false}>
          <EuiButton
            fill
            onClick={() =>
              share.url.locators
                .get<IndexManagementLocatorParams>(INDEX_MANAGEMENT_LOCATOR_ID)
                ?.navigate({ page: 'index_details', indexName: indexNameForMethod(method) })
            }
            data-test-subj="elasticsearchHomeGuidedApiViewIndexButton"
            data-telemetry-id={getTelemetryId('guidedApi-viewIndex')}
          >
            {i18n.translate('xpack.elasticsearchHome.guidedApiWizard.viewIndexButtonLabel', {
              defaultMessage: 'View index',
            })}
          </EuiButton>
        </EuiFlexItem>
      }
    />
  );
};
