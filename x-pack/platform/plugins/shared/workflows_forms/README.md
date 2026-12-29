# Workflows Forms

The public, chromeless app that renders Workflow Forms. It loads on anonymous pages.

A workflow with a `form` trigger gets a secret URL, `/forms/{formLinkId}`. The link id holds the form saved object id and the form secret, so the URL shows no workflow or form id. A visitor without a Kibana session opens the URL, fills the form, and starts the workflow. The `workflowsManagement` plugin serves the form shell and the form API.
