# Workflows Pages

The public, chromeless app that renders Workflow Pages forms. It loads on anonymous pages.

A workflow with a `page` trigger gets a secret URL, `/pages/{workflowId}/{pageId}/k/{secret}`. A visitor without a Kibana session opens the URL, fills the form, and starts the workflow. The `workflowsManagement` plugin serves the page shell and the page API.
