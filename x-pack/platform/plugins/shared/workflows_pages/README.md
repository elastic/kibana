# Workflows Pages

The public, chromeless app that renders Workflow Pages forms. It loads on anonymous pages.

A workflow with a `page` trigger gets a secret URL, `/pages/{pageLinkId}`. The link id holds the page saved object id and the page secret, so the URL shows no workflow or page id. A visitor without a Kibana session opens the URL, fills the form, and starts the workflow. The `workflowsManagement` plugin serves the page shell and the page API.
