/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { HOME_PATHS } from '../../../common/constants';
import { API_KEY_PLACEHOLDER } from '../constants';
import type { WizardDocumentationEntry, WizardHomeCard } from '../types';

export const SAMPLE_APP_HOME_CARD: WizardHomeCard = {
  key: 'sampleApp',
  path: HOME_PATHS.sampleApp,
  title: i18n.translate('xpack.elasticsearchHome.wizards.sampleApp.title', {
    defaultMessage: 'Clone a sample app',
  }),
  getDescription: (isServerless: boolean): string =>
    isServerless
      ? i18n.translate('xpack.elasticsearchHome.integratedHome.wizardCards.sampleAppProject', {
          defaultMessage: 'Connect your project to a working app to explore search capabilities.',
        })
      : i18n.translate('xpack.elasticsearchHome.integratedHome.wizardCards.sampleAppCluster', {
          defaultMessage: 'Connect your cluster to a working app to explore search capabilities.',
        }),
};

export type DemoId = 'semantic' | 'multimodal' | 'rag';

export interface SampleDemo {
  id: DemoId;
  title: string;
  description: string;
  features: string[];
  /** Path inside the cloned elasticsearch-labs repository. */
  directory: string;
  runStepTitle: string;
  thingsToTry: string[];
}

export const SAMPLE_DEMOS: Record<DemoId, SampleDemo> = {
  semantic: {
    id: 'semantic',
    title: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.semantic.title', {
      defaultMessage: 'Semantic search',
    }),
    description: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.semantic.description', {
      defaultMessage: 'Auto-generated sections, full text, semantic and hybrid search.',
    }),
    features: [
      i18n.translate('xpack.elasticsearchHome.sampleAppWizard.semantic.textModesLabel', {
        defaultMessage: 'Text, semantic and hybrid modes',
      }),
      i18n.translate('xpack.elasticsearchHome.sampleAppWizard.semantic.summaryLabel', {
        defaultMessage: 'AI summary of top results',
      }),
      i18n.translate('xpack.elasticsearchHome.sampleAppWizard.semantic.queryInspectorLabel', {
        defaultMessage: 'Query inspector',
      }),
    ],
    directory: 'use-cases/semantic-search',
    runStepTitle: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.semantic.runStepTitle', {
      defaultMessage: 'Run semantic search',
    }),
    thingsToTry: [
      i18n.translate('xpack.elasticsearchHome.sampleAppWizard.semantic.searchDescription', {
        defaultMessage: 'Search "stormy sea" and compare the semantic matches.',
      }),
      i18n.translate('xpack.elasticsearchHome.sampleAppWizard.semantic.missingWordsDescription', {
        defaultMessage: 'Try a query whose words do not appear in the catalog.',
      }),
    ],
  },
  multimodal: {
    id: 'multimodal',
    title: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.multimodal.title', {
      defaultMessage: 'Multimodal search',
    }),
    description: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.multimodal.description', {
      defaultMessage: 'Search across text and images, including reverse-image search.',
    }),
    features: [
      i18n.translate('xpack.elasticsearchHome.sampleAppWizard.multimodal.textAndImageLabel', {
        defaultMessage: 'Text and image search',
      }),
      i18n.translate('xpack.elasticsearchHome.sampleAppWizard.multimodal.reverseImageLabel', {
        defaultMessage: 'Reverse image search',
      }),
    ],
    directory: 'use-cases/multimodal-demo',
    runStepTitle: i18n.translate(
      'xpack.elasticsearchHome.sampleAppWizard.multimodal.runStepTitle',
      { defaultMessage: 'Run multimodal search' }
    ),
    thingsToTry: [
      i18n.translate('xpack.elasticsearchHome.sampleAppWizard.multimodal.bronzeHelmetDescription', {
        defaultMessage: 'Search "bronze helmet" and read the image matches.',
      }),
      i18n.translate('xpack.elasticsearchHome.sampleAppWizard.multimodal.uploadImageDescription', {
        defaultMessage: 'Upload an image and find similar objects.',
      }),
    ],
  },
  rag: {
    id: 'rag',
    title: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.rag.title', {
      defaultMessage: 'Retrieval-augmented generation',
    }),
    description: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.rag.description', {
      defaultMessage:
        'Answers from the semantic index, with citations, reranked retrieval, and generations from your model provider.',
    }),
    features: [
      i18n.translate('xpack.elasticsearchHome.sampleAppWizard.rag.citedAnswersLabel', {
        defaultMessage: 'Cited answers',
      }),
      i18n.translate('xpack.elasticsearchHome.sampleAppWizard.rag.rerankedRetrievalLabel', {
        defaultMessage: 'Reranked retrieval',
      }),
      i18n.translate('xpack.elasticsearchHome.sampleAppWizard.rag.modelProviderLabel', {
        defaultMessage: 'Your model provider',
      }),
    ],
    directory: 'use-cases/rag-demo',
    runStepTitle: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.rag.runStepTitle', {
      defaultMessage: 'Run retrieval-augmented generation',
    }),
    thingsToTry: [
      i18n.translate('xpack.elasticsearchHome.sampleAppWizard.rag.askQuestionDescription', {
        defaultMessage: 'Ask a question about an artwork and read the cited answer.',
      }),
      i18n.translate('xpack.elasticsearchHome.sampleAppWizard.rag.compareSourcesDescription', {
        defaultMessage: 'Compare the cited sources with the search results.',
      }),
    ],
  },
};

export const DEMO_ORDER: DemoId[] = ['semantic', 'multimodal', 'rag'];

export const buildSetupCommands = (repoUrl: string, directory: string): string => {
  const envComment = i18n.translate('xpack.elasticsearchHome.sampleAppWizard.envComment', {
    defaultMessage: 'Add your endpoint and API key to .env (see section below)',
  });

  return [
    `git clone ${repoUrl}`,
    'cd elasticsearch-labs',
    `# ${envComment}`,
    `cd ${directory}`,
    'npm install',
    'npm run setup',
    'npm run dev',
  ].join('\n');
};

export const buildEnvSnippet = (elasticsearchUrl: string): string =>
  [`ELASTICSEARCH_URL=${elasticsearchUrl}`, `ELASTICSEARCH_API_KEY=${API_KEY_PLACEHOLDER}`].join(
    '\n'
  );

export const buildAgentPrompt = (
  repoUrl: string,
  directory: string,
  elasticsearchUrl: string
): string =>
  [
    i18n.translate('xpack.elasticsearchHome.sampleAppWizard.agentPromptIntro', {
      defaultMessage:
        'Clone {repoUrl} and open {directory}. Point the demo at my Elasticsearch endpoint and ask me for an API key before writing .env.',
      values: { repoUrl, directory },
    }),
    '',
    buildEnvSnippet(elasticsearchUrl),
    '',
    i18n.translate('xpack.elasticsearchHome.sampleAppWizard.agentPromptOutro', {
      defaultMessage: 'Then install dependencies, load the sample data, and start the app.',
    }),
  ].join('\n');

export const SAMPLE_APP_DOCUMENTATION: readonly WizardDocumentationEntry[] = [
  {
    id: 'elasticsearchHomeSampleAppDocsRepo',
    title: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.docs.repoTitle', {
      defaultMessage: 'Search reference repo',
    }),
    description: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.docs.repoDescription', {
      defaultMessage: 'Source for the demos on GitHub. Read it, fork it, point it at your index.',
    }),
    href: (links) => links.enterpriseSearch.searchLabsRepo,
  },
  {
    id: 'elasticsearchHomeSampleAppDocsMultimodal',
    title: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.docs.multimodalTitle', {
      defaultMessage: 'Multimodal search',
    }),
    description: i18n.translate(
      'xpack.elasticsearchHome.sampleAppWizard.docs.multimodalDescription',
      { defaultMessage: 'Search images, audio, video and PDFs by meaning.' }
    ),
    href: (links) => links.enterpriseSearch.vectorSearch,
  },
  {
    id: 'elasticsearchHomeSampleAppDocsSemantic',
    title: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.docs.semanticTitle', {
      defaultMessage: 'Semantic search',
    }),
    description: i18n.translate(
      'xpack.elasticsearchHome.sampleAppWizard.docs.semanticDescription',
      { defaultMessage: 'Find results by meaning with semantic_text.' }
    ),
    href: (links) => links.enterpriseSearch.semanticSearch,
  },
  {
    id: 'elasticsearchHomeSampleAppDocsHybrid',
    title: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.docs.hybridTitle', {
      defaultMessage: 'Hybrid search',
    }),
    description: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.docs.hybridDescription', {
      defaultMessage: 'Blend keyword and vector rankings into one result list.',
    }),
    href: (links) => links.enterpriseSearch.hybridSemanticText,
  },
];
