# GitHub Control Center

A multi-account GitHub workspace built with React, Vite, Supabase Auth, Vercel Functions and encrypted server-side GitHub OAuth tokens.

## Included modules

- **Workspace & accounts:** Supabase email/password sign-in, multiple connected GitHub identities, account switching and disconnect.
- **Repository manager:** list, create and edit repositories.
- **File & folder manager:** browse nested folders, create folders, create/edit text files, rename/move files and folders, delete files/folders, and navigate breadcrumbs.
- **Smart ZIP upload:** preserve nested paths, automatically remove one common outer wrapper folder, or choose to keep/remove it. Binary files are uploaded as base64 without UTF-8 corruption. Empty folders receive `.gitkeep`.
- **Git manager:** create, rename and delete branches; checkout a branch in the workspace; inspect recent commits; compare and merge branches.
- **Automation center:** list workflows, edit workflow YAML, add/update a schedule, dispatch workflows, enable/disable workflows, rerun and cancel runs.
- **Existing views:** open pull request list and recent Actions run list. The Activity navigation entry remains a placeholder for a future audit timeline.
- **Security:** GitHub tokens remain encrypted in Supabase and are decrypted only in the Vercel API function. Browser code receives account metadata, not OAuth tokens.

## Important behavior and limits

- GitHub does not track empty folders. The app adds `.gitkeep` to keep an empty folder visible.
- ZIP uploads are split into bounded commits to stay under serverless request-size limits. If a later batch fails, earlier batches may already have been committed; check the repository before retrying.
- A single file larger than the safe browser upload threshold is rejected with a message. Split very large ZIPs into smaller uploads.
- Moving a folder is limited to 50 tracked files per operation so the move can be completed in one commit.
- The inline editor is for UTF-8 text files. Binary assets can be uploaded, moved, and deleted without corruption.
- Branch rename is implemented as create-new-ref then delete-old-ref. GitHub PR references and external integrations may need manual updates.
- Merging branches and deleting repository content change GitHub data. Review the selected repository and branch before confirming.
- GitHub Actions scheduled workflows use **UTC**. GitHub may delay scheduled runs during high load, and scheduled workflows must be present on the default branch. The six-hour preset is `0 */6 * * *`.
- The GitHub OAuth app must have the `repo`, `workflow`, `read:user`, and `user:email` scopes. Organization policies may still restrict individual repositories or Actions operations.

## Environment variables

Set these in Vercel. Keep secrets server-side and never add them to a `VITE_` variable.

### Frontend (public)

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

### Vercel server-only

- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY`
- `APP_URL` (for production: `https://github-control-center.vercel.app`, no trailing slash)
- `GITHUB_CLIENT_ID`
- `GITHUB_CLIENT_SECRET`
- `GITHUB_TOKEN_ENCRYPTION_KEY` (at least 32 bytes)

The Supabase publishable key is designed to be public; the Supabase secret key, GitHub OAuth secret, and encryption key must never be exposed to the browser.

## GitHub OAuth callback

Configure the OAuth App callback URL exactly as:

`https://github-control-center.vercel.app/api/github/callback`

The OAuth scopes are requested by the server when the user connects a GitHub identity.

## Supabase

Keep the existing `github_accounts`, `github_oauth_states`, `audit_logs` tables and `consume_github_oauth_state(text)` RPC from the included migrations. No new database tables are required for these modules.

If this is an existing Supabase project, confirm that both migration files have already been applied. Do not replace existing production secrets with values from `.env.example`.

## Local development

1. Copy `.env.example` to `.env.local`.
2. Fill in the public Supabase URL and publishable key.
3. Configure the server-side variables in your local Vercel environment (`vercel dev`) or equivalent secure local setup.
4. Run `npm install`.
5. Run `npm run build`.
6. Deploy the repository to Vercel.

## Deployment

1. Upload the project files to the repository root (do not add an extra nested project directory).
2. In Vercel, keep the existing `github-control-center` project and `nexus` team.
3. Confirm the Root Directory is the repository root.
4. Confirm the environment variables listed above are present for Production and Preview as appropriate.
5. Deploy and check the Vercel build log.
6. Sign in, connect a test GitHub identity, and run the manual smoke checklist in `tests/smoke-checklist.md`.

## Testing status

Source files were syntax-checked in this environment. A full dependency install and production build could not be completed here because the npm registry was unreachable. Run `npm install` and `npm run build` in GitHub Actions or locally before relying on the deployment.
