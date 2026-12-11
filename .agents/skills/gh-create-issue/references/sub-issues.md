# Sub-issues

GitHub's sub-issue API creates real parent-child relationships (not tasklists).

1. Create the child issues first, with full descriptions.
2. Get the GraphQL IDs:

   ```bash
   gh api graphql -f query='{ repository(owner:"elastic",name:"kibana") { issue(number:N) { id } } }'
   ```

3. Link them:

   ```bash
   gh api graphql -f query="mutation { addSubIssue(input:{issueId:\"PARENT_ID\",subIssueId:\"CHILD_ID\"}) { issue { number } } }"
   ```

4. Verify: `gh api repos/elastic/kibana/issues/NUM/sub_issues`

Other mutations: `removeSubIssue`, `reprioritizeSubIssue`.
