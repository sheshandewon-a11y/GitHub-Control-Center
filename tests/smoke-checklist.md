# Manual smoke checklist

## Authentication and account security
- [ ] Create a workspace user, confirm email and sign in.
- [ ] Sign out and sign back in.
- [ ] Confirm unauthenticated API requests return 401.
- [ ] Connect two GitHub identities and switch between them.
- [ ] Verify tokens do not appear in browser responses or local storage.
- [ ] Disconnect a test identity and verify it disappears.

## Repository and files
- [ ] List, create and edit a test repository.
- [ ] Load branches, pull requests and Actions for a selected repository.
- [ ] Browse root and nested folders.
- [ ] Create a folder and confirm `.gitkeep` is hidden in the browser.
- [ ] Create/edit a UTF-8 text file and confirm a Git commit is created.
- [ ] Upload a ZIP with one outer folder and test Auto, Keep and Strip modes.
- [ ] Upload a ZIP containing nested folders and an image; verify binary file hash/content remains intact.
- [ ] Rename/move a file and a folder; verify destination paths and source removal.
- [ ] Delete a test file and a test folder; verify all descendants are removed.
- [ ] Confirm oversized ZIP files are rejected with a clear message.

## Git manager
- [ ] Create a branch from the selected base branch.
- [ ] Checkout the new branch in the workspace.
- [ ] Rename a disposable branch.
- [ ] Delete a disposable unprotected branch.
- [ ] Review recent commits.
- [ ] Compare two branches and inspect the diff.
- [ ] Merge disposable branches only after reviewing the compare result.

## Automation center
- [ ] List workflows and open workflow YAML.
- [ ] Save a harmless YAML edit on a test branch.
- [ ] Apply the six-hour schedule and verify `0 */6 * * *` in the workflow file.
- [ ] Confirm the workflow file is on the repository default branch before expecting scheduled runs.
- [ ] Dispatch a test workflow.
- [ ] Disable and re-enable a workflow.
- [ ] Rerun a completed test run and cancel a running test run.

## Production
- [ ] Verify Vercel Production build succeeds.
- [ ] Verify Supabase auth and GitHub OAuth callback work on the production domain.
- [ ] Test the dashboard on mobile and desktop.
