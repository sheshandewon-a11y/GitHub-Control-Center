import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { createCipheriv, createDecipheriv, randomBytes, hkdfSync } from 'node:crypto';

const { SUPABASE_URL, SUPABASE_SECRET_KEY, APP_URL } = process.env;
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY || !APP_URL) {
  throw new Error('Missing SUPABASE_URL, SUPABASE_SECRET_KEY or APP_URL.');
}
const db = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});
const callbackUrl = `${APP_URL.replace(/\/+$/, '')}/api/github/callback`;

function key() {
  const secret = process.env.GITHUB_TOKEN_ENCRYPTION_KEY || '';
  if (Buffer.byteLength(secret) < 32) throw new Error('GITHUB_TOKEN_ENCRYPTION_KEY must be at least 32 bytes.');
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret), Buffer.from('github-control-center'), Buffer.from('token-storage:v1'), 32));
}
function encrypt(token: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}
function decrypt(v: {iv:string;tag:string;data:string}) {
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(v.iv, 'base64'));
  d.setAuthTag(Buffer.from(v.tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(v.data, 'base64')), d.final()]).toString('utf8');
}
function fail(message: string, status = 400) { return Object.assign(new Error(message), { status }); }
async function requireUser(req: VercelRequest) {
  const h = String(req.headers.authorization || '');
  const jwt = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!jwt) throw fail('Sign in required.', 401);
  const { data, error } = await db.auth.getUser(jwt);
  if (error || !data.user) throw fail('Session is invalid.', 401);
  return data.user.id;
}
async function gh(token: string, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'GitHub-Control-Center',
      'Content-Type': 'application/json'
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data: any = await response.json().catch(() => ({}));
  if (!response.ok) throw fail(data.message || `GitHub API returned ${response.status}`, response.status);
  return { data, link: response.headers.get('link') || '' };
}
async function accountFor(userId: string, id: string) {
  if (!id) throw fail('Account ID is required.');
  const { data, error } = await db.from('github_accounts').select('*').eq('user_id', userId).eq('id', id).single();
  if (error || !data) throw fail('GitHub account not found.', 404);
  return data;
}
function repoPath(fullName: string) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(fullName)) throw fail('Valid owner/repository is required.');
  return fullName.split('/').map(encodeURIComponent).join('/');
}
function sendError(res: VercelResponse, e: any) {
  console.error('GitHub API error:', e);
  return res.status(e.status || 500).json({ error: e.message || 'Unexpected server error.' });
}

function httpError(message: string, status = 400) {
  return Object.assign(new Error(message), { status });
}

async function github(token: string, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'GitHub-Control-Center',
      'Content-Type': 'application/json'
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data: any = await response.json().catch(() => ({}));
  if (!response.ok) throw httpError(data.message || `GitHub API returned ${response.status}`, response.status);
  return data;
}

function safePath(value: unknown) {
  const path = String(value || '');
  if (!path || path.startsWith('/') || path.split('/').some(part => !part || part === '.' || part === '..')) {
    throw httpError('A valid repository-relative path is required.');
  }
  return path.split('/').map(encodeURIComponent).join('/');
}

function safeBranch(value: unknown) {
  const name = String(value || '');
  if (!name || name.length > 240 || name.startsWith('-') || name.includes('..') || name.includes(' ')) {
    throw httpError('A valid branch name is required.');
  }
  return name;
}

async function handleAdvanced(
  req: VercelRequest,
  res: VercelResponse,
  route: string,
  token: string,
  encodedRepoPath: string
) {
  const repo = encodedRepoPath;
  const body: any = req.body || {};

  // Git Manager: branch lifecycle
  if (route === 'git/branches' && req.method === 'GET') {
    const data = await github(token, `/repos/${repo}/branches?per_page=100`);
    return res.json({ branches: data.map((b: any) => ({
      name: b.name, protected: b.protected, commitSha: b.commit.sha
    })) });
  }
  if (route === 'git/branches' && req.method === 'POST') {
    const name = safeBranch(body.name);
    const from = safeBranch(body.from || 'main');
    const base = await github(token, `/repos/${repo}/git/ref/heads/${encodeURIComponent(from)}`);
    await github(token, `/repos/${repo}/git/refs`, 'POST', {
      ref: `refs/heads/${name}`, sha: base.object.sha
    });
    return res.status(201).json({ ok: true, branch: name, sha: base.object.sha });
  }
  if (route === 'git/branches' && req.method === 'PATCH') {
    const oldName = safeBranch(body.oldName);
    const newName = safeBranch(body.newName);
    if (oldName === newName) throw httpError('Choose a different branch name.');
    const current = await github(token, `/repos/${repo}/git/ref/heads/${encodeURIComponent(oldName)}`);
    await github(token, `/repos/${repo}/git/refs`, 'POST', {
      ref: `refs/heads/${newName}`, sha: current.object.sha
    });
    try {
      await github(token, `/repos/${repo}/git/refs/heads/${encodeURIComponent(oldName)}`, 'DELETE');
    } catch (error) {
      // If deletion fails, remove the new ref to avoid leaving a duplicate branch.
      try {
        await github(token, `/repos/${repo}/git/refs/heads/${encodeURIComponent(newName)}`, 'DELETE');
      } catch { /* keep the original GitHub error */ }
      throw error;
    }
    return res.json({ ok: true, oldName, newName });
  }
  if (route === 'git/branches' && req.method === 'DELETE') {
    const name = safeBranch(req.query.name || body.name);
    await github(token, `/repos/${repo}/git/refs/heads/${encodeURIComponent(name)}`, 'DELETE');
    return res.json({ ok: true, deleted: name });
  }

  // Git Manager: commits, commit detail/diff, compare and merge
  if (route === 'git/commits' && req.method === 'GET') {
    const sha = String(req.query.sha || '');
    const page = Math.max(1, Math.min(100, Number(req.query.page || 1)));
    const data = await github(token, `/repos/${repo}/commits?per_page=30&page=${page}${sha ? `&sha=${encodeURIComponent(sha)}` : ''}`);
    return res.json({ commits: data.map((c: any) => ({
      sha: c.sha, message: c.commit?.message, author: c.commit?.author?.name,
      date: c.commit?.author?.date, html_url: c.html_url
    })) });
  }
  if (route === 'git/commit' && req.method === 'GET') {
    const sha = String(req.query.sha || '');
    if (!/^[a-f0-9]{7,40}$/i.test(sha)) throw httpError('A valid commit SHA is required.');
    const data = await github(token, `/repos/${repo}/commits/${encodeURIComponent(sha)}`);
    return res.json({ commit: {
      sha: data.sha, message: data.commit?.message, author: data.commit?.author,
      stats: data.stats, files: (data.files || []).map((f: any) => ({
        filename: f.filename, status: f.status, additions: f.additions,
        deletions: f.deletions, changes: f.changes, patch: f.patch
      }))
    } });
  }
  if (route === 'git/compare' && req.method === 'GET') {
    const base = safeBranch(req.query.base);
    const head = safeBranch(req.query.head);
    const data = await github(token, `/repos/${repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`);
    return res.json({ comparison: {
      status: data.status, ahead_by: data.ahead_by, behind_by: data.behind_by,
      total_commits: data.total_commits,
      commits: (data.commits || []).map((c: any) => ({
        sha: c.sha, message: c.commit?.message, html_url: c.html_url
      })),
      files: (data.files || []).map((f: any) => ({
        filename: f.filename, status: f.status, additions: f.additions,
        deletions: f.deletions, patch: f.patch
      }))
    } });
  }
  if (route === 'git/merge' && req.method === 'POST') {
    const base = safeBranch(body.base);
    const head = safeBranch(body.head);
    const message = String(body.commitMessage || `Merge ${head} into ${base}`).slice(0, 500);
    const data = await github(token, `/repos/${repo}/merges`, 'POST', {
      base, head, commit_message: message
    });
    return res.json({ merged: true, sha: data.sha, html_url: data.html_url });
  }

  // Automation Center: workflows, run/dispatch/cancel/rerun and enable/disable
  if (route === 'automation/workflows' && req.method === 'GET') {
    const data = await github(token, `/repos/${repo}/actions/workflows?per_page=100`);
    return res.json({ workflows: (data.workflows || []).map((w: any) => ({
      id: w.id, name: w.name, path: w.path, state: w.state,
      badge_url: w.badge_url, html_url: w.html_url
    })) });
  }
  if (route === 'automation/dispatch' && req.method === 'POST') {
    const workflowId = String(body.workflowId || '');
    const ref = safeBranch(body.ref || 'main');
    if (!/^[0-9]+$/.test(workflowId) && !workflowId.endsWith('.yml') && !workflowId.endsWith('.yaml')) {
      throw httpError('A valid workflow ID or workflow file is required.');
    }
    await github(token, `/repos/${repo}/actions/workflows/${encodeURIComponent(workflowId)}/dispatches`, 'POST', {
      ref, inputs: body.inputs || {}
    });
    return res.json({ ok: true, dispatched: workflowId, ref });
  }
  if (route.startsWith('automation/runs/') && req.method === 'POST') {
    const parts = route.split('/');
    const runId = parts[2];
    const action = parts[3];
    if (!/^[0-9]+$/.test(runId) || !['rerun', 'cancel'].includes(action)) throw httpError('Invalid workflow run action.');
    await github(token, `/repos/${repo}/actions/runs/${runId}/${action}`, 'POST');
    return res.json({ ok: true, runId, action });
  }
  if (route.startsWith('automation/workflows/') && req.method === 'POST') {
    const parts = route.split('/');
    const workflowId = parts[2];
    const action = parts[3];
    if (!/^[0-9]+$/.test(workflowId) || !['enable', 'disable'].includes(action)) throw httpError('Invalid workflow state action.');
    await github(token, `/repos/${repo}/actions/workflows/${workflowId}/${action}`, 'PUT');
    return res.json({ ok: true, workflowId, state: action === 'enable' ? 'active' : 'disabled' });
  }
  if (route === 'automation/workflow-file' && req.method === 'GET') {
    const path = safePath(req.query.path);
    const ref = safeBranch(req.query.ref || 'main');
    const data = await github(token, `/repos/${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`);
    return res.json({ file: {
      path: data.path, sha: data.sha, encoding: data.encoding,
      content: data.content, size: data.size
    } });
  }
  if (route === 'automation/workflow-file' && req.method === 'PUT') {
    const path = safePath(body.path);
    if (!path.startsWith('.github/workflows/')) throw httpError('Workflow files must be inside .github/workflows/.');
    const branch = safeBranch(body.branch || 'main');
    const content = String(body.content ?? '');
    if (content.length > 500000) throw httpError('Workflow file is too large.');
    let sha: string | undefined;
    try {
      const existing = await github(token, `/repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`);
      sha = existing.sha;
    } catch (e: any) {
      if (e.status !== 404) throw e;
    }
    const data = await github(token, `/repos/${repo}/contents/${path}`, 'PUT', {
      message: String(body.message || `Update ${path}`).slice(0, 500),
      content: Buffer.from(content, 'utf8').toString('base64'),
      branch,
      ...(sha ? { sha } : {})
    });
    return res.json({ ok: true, commit: data.commit?.sha, content: data.content?.path || path });
  }

  return res.status(404).json({ error: 'Advanced API route not found.', route });
}


export default async function handler(req: VercelRequest, res: VercelResponse) {
  const path = new URL(req.url || '/', 'https://local.invalid').pathname.replace(/^\/api\/github\/?/, '').replace(/\/+$/, '');
  const q = req.query.route;
  const route = Array.isArray(q) ? q.join('/') : String(q || path);
  try {
    if (route === 'callback' && req.method === 'GET') {
      const state = String(req.query.state || '');
      const code = String(req.query.code || '');
      if (!state) return res.redirect(`${APP_URL}/?github=state_expired`);
      const { data: consumed, error } = await db.rpc('consume_github_oauth_state', { p_state: state });
      const saved = consumed?.[0];
      if (error || !saved) return res.redirect(`${APP_URL}/?github=state_expired`);
      if (!code || req.query.error) return res.redirect(`${APP_URL}/?github=denied`);
      const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: process.env.GITHUB_CLIENT_ID, client_secret: process.env.GITHUB_CLIENT_SECRET, code, redirect_uri: callbackUrl })
      });
      const td: any = await tokenRes.json();
      if (!tokenRes.ok || !td.access_token) return res.redirect(`${APP_URL}/?github=token_exchange_failed`);
      const profile = (await gh(td.access_token, '/user')).data;
      const record = {
        user_id: saved.user_id, github_id: profile.id, login: profile.login, name: profile.name,
        email: profile.email || null, avatar_url: profile.avatar_url, profile_url: profile.html_url,
        account_type: profile.type || 'User', scopes: String(td.scope || '').split(/[ ,]+/).filter(Boolean),
        encrypted_token: encrypt(td.access_token), updated_at: new Date().toISOString()
      };
      const { error: saveError } = await db.from('github_accounts').upsert(record, { onConflict: 'user_id,github_id' });
      if (saveError) return res.redirect(`${APP_URL}/?github=save_failed`);
      return res.redirect(`${APP_URL}/?github=connected`);
    }

    const userId = await requireUser(req);

    if (route === 'status' && req.method === 'GET') {
      const missing = ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'].filter(k => !process.env[k]);
      return res.json({ configured: missing.length === 0, missing });
    }
    if (route === 'connect' && req.method === 'POST') {
      if (!process.env.GITHUB_CLIENT_ID || !process.env.GITHUB_CLIENT_SECRET) throw fail('GitHub OAuth is not configured.', 500);
      const state = randomBytes(32).toString('hex');
      const { error } = await db.from('github_oauth_states').insert({
        state, user_id: userId, expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString()
      });
      if (error) throw error;
      const url = new URL('https://github.com/login/oauth/authorize');
      url.search = new URLSearchParams({
        client_id: process.env.GITHUB_CLIENT_ID, redirect_uri: callbackUrl,
        scope: 'repo workflow read:user user:email', state
      }).toString();
      return res.json({ authorizationUrl: url.toString() });
    }
    if (route === 'accounts' && req.method === 'GET') {
      const { data, error } = await db.from('github_accounts')
        .select('id,github_id,login,name,email,avatar_url,profile_url,account_type,scopes,connected_at')
        .eq('user_id', userId).order('connected_at', { ascending: true });
      if (error) throw error;
      return res.json({ accounts: data || [] });
    }
    if (route.startsWith('accounts/') && req.method === 'DELETE') {
      const id = route.split('/')[1];
      const a = await accountFor(userId, id);
      const token = decrypt(a.encrypted_token);
      const clientId = process.env.GITHUB_CLIENT_ID || '';
      const clientSecret = process.env.GITHUB_CLIENT_SECRET || '';
      const revoke = await fetch(`https://api.github.com/applications/${encodeURIComponent(clientId)}/token`, {
        method: 'DELETE',
        headers: { Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ access_token: token })
      });
      if (!revoke.ok && revoke.status !== 404) throw fail('GitHub did not confirm token revocation.', 502);
      const { error } = await db.from('github_accounts').delete().eq('id', id).eq('user_id', userId);
      if (error) throw error;
      return res.json({ ok: true });
    }

    const accountId = String(req.query.accountId || (req.body as any)?.accountId || '');
    const account = await accountFor(userId, accountId);
    const token = decrypt(account.encrypted_token);

    if (route === 'repositories' && req.method === 'GET') {
      const result = await gh(token, '/user/repos?visibility=all&affiliation=owner,collaborator,organization_member&sort=updated&per_page=100');
      return res.json({ repositories: result.data.map((r: any) => ({
        id:r.id,name:r.name,full_name:r.full_name,description:r.description,private:r.private,
        html_url:r.html_url,language:r.language,stargazers_count:r.stargazers_count,
        updated_at:r.updated_at,default_branch:r.default_branch,archived:r.archived,
        topics:r.topics || [], fork:r.fork, permissions:r.permissions || {}
      })) });
    }

    if (route === 'repository' && req.method === 'POST') {
      const body = req.body || {};
      if (!/^[a-zA-Z0-9._-]{1,100}$/.test(String(body.name || ''))) throw fail('Repository name is required and may contain letters, numbers, dots, underscores and hyphens.');
      const result = await gh(token, '/user/repos', 'POST', {
        name: body.name, description: body.description || '', private: !!body.private,
        auto_init: true, has_issues: true, has_projects: true, has_wiki: true
      });
      return res.status(201).json({ repository: result.data });
    }

    const fullName = String(req.query.repository || (req.body as any)?.repository || '');
    const rp = repoPath(fullName);

    // Advanced Git Manager and Automation Center routes share the same
    // authenticated account/token resolution as the original API.
    if (route.startsWith('advanced/')) {
      return await handleAdvanced(req, res, route.slice('advanced/'.length), token, rp);
    }
    if (route === 'repository' && req.method === 'PATCH') {
      const body = req.body || {};
      const result = await gh(token, `/repos/${rp}`, 'PATCH', {
        name: body.name, description: body.description, private: body.private,
        archived: body.archived, homepage: body.homepage,
        has_issues: body.has_issues, has_wiki: body.has_wiki,
        default_branch: body.default_branch
      });
      return res.json({ repository: result.data });
    }
    if (route === 'repository' && req.method === 'DELETE') {
      await gh(token, `/repos/${rp}`, 'DELETE');
      return res.json({ ok: true });
    }
    if (route === 'branches' && req.method === 'GET') {
      const result = await gh(token, `/repos/${rp}/branches?per_page=100`);
      return res.json({ branches: result.data.map((b: any) => ({ name:b.name, protected:b.protected, commitSha:b.commit.sha })) });
    }
    if (route === 'branches' && req.method === 'POST') {
      const body = req.body || {};
      const base = await gh(token, `/repos/${rp}/git/ref/heads/${encodeURIComponent(body.from || 'main')}`);
      await gh(token, `/repos/${rp}/git/refs`, 'POST', { ref: `refs/heads/${body.name}`, sha: base.data.object.sha });
      return res.status(201).json({ ok: true, branch: body.name });
    }
    if (route === 'pulls' && req.method === 'GET') {
      const result = await gh(token, `/repos/${rp}/pulls?state=open&per_page=50`);
      return res.json({ pullRequests: result.data });
    }
    if (route === 'actions' && req.method === 'GET') {
      const result = await gh(token, `/repos/${rp}/actions/runs?per_page=30`);
      return res.json({ runs: result.data.workflow_runs || [] });
    }
    if (route === 'files' && req.method === 'GET') {
      const ref = String(req.query.ref || '');
      const p = String(req.query.path || '');
      const suffix = p ? `/${p.split('/').map(encodeURIComponent).join('/')}` : '';
      const result = await gh(token, `/repos/${rp}/contents${suffix}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`);
      return res.json({ files: result.data });
    }
    if (route === 'file' && req.method === 'GET') {
      const p = String(req.query.path || '');
      const ref = String(req.query.ref || '');
      if (!p) throw fail('File path is required.');
      const result = await gh(token, `/repos/${rp}/contents/${p.split('/').map(encodeURIComponent).join('/')}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`);
      return res.json({ file: result.data });
    }
    if (route === 'files' && req.method === 'POST') {
      const body = req.body || {};
      const branch = String(body.branch || 'main');
      if (!branch || branch.length > 240 || branch.startsWith('-') || branch.includes('..') || branch.includes(' ')) throw fail('A valid target branch is required.');
      const ref = await gh(token, `/repos/${rp}/git/ref/heads/${encodeURIComponent(branch)}`);
      const commit = await gh(token, `/repos/${rp}/git/commits/${ref.data.object.sha}`);
      const baseTree = commit.data.tree.sha;
      const files = Array.isArray(body.files) ? body.files : [];
      const deletePaths = Array.isArray(body.deletePaths) ? body.deletePaths : [];
      if (!files.length && !deletePaths.length) throw fail('No file changes were supplied.');
      if (files.length + deletePaths.length > 100) throw fail('A single commit can contain at most 100 file changes.');
      const entries: any[] = [];
      const seen = new Set<string>();
      const safeRepoPath = (value: unknown) => {
        const valuePath = String(value || '');
        if (!valuePath || valuePath.startsWith('/') || valuePath.split('/').some((part: string) => !part || part === '.' || part === '..')) {
          throw fail('A valid repository-relative file path is required.');
        }
        if (valuePath.length > 500) throw fail('File path is too long.');
        return valuePath;
      };
      const prepared = files.map((f: any) => {
        const path = safeRepoPath(f.path);
        if (seen.has(path)) throw fail(`Duplicate path in commit: ${path}`);
        seen.add(path);
        const isBase64 = f.encoding === 'base64';
        const content = String(isBase64 ? (f.contentBase64 ?? f.content ?? '') : (f.content ?? ''));
        if (content.length > 8_000_000) throw fail(`File is too large: ${path}`);
        return { path, content, encoding: isBase64 ? 'base64' : 'utf-8', mode: f.mode };
      });
      // Limit concurrency to reduce latency without flooding GitHub's API.
      for (let i = 0; i < prepared.length; i += 5) {
        const batch = prepared.slice(i, i + 5);
        const blobs = await Promise.all(batch.map(async (f: any) => {
          const blob = await gh(token, `/repos/${rp}/git/blobs`, 'POST', { content: f.content, encoding: f.encoding });
          return { path: f.path, mode: ['100644','100755','120000'].includes(String(f.mode)) ? String(f.mode) : '100644', type: 'blob', sha: blob.data.sha };
        }));
        entries.push(...blobs);
      }
      for (const rawPath of deletePaths) {
        const path = safeRepoPath(rawPath);
        if (seen.has(path)) throw fail(`A path cannot be uploaded and deleted in the same commit: ${path}`);
        seen.add(path);
        entries.push({ path, mode: '100644', type: 'blob', sha: null });
      }
      const tree = await gh(token, `/repos/${rp}/git/trees`, 'POST', { base_tree: baseTree, tree: entries });
      const next = await gh(token, `/repos/${rp}/git/commits`, 'POST', {
        message: String(body.message || 'Update files via GitHub Control Center').slice(0, 500),
        tree: tree.data.sha, parents: [ref.data.object.sha]
      });
      await gh(token, `/repos/${rp}/git/refs/heads/${encodeURIComponent(branch)}`, 'PATCH', { sha: next.data.sha, force: false });
      return res.json({ ok: true, commit: next.data.sha, count: entries.length });
    }

    if (route === 'blob' && req.method === 'GET') {
      const sha = String(req.query.sha || '');
      if (!/^[a-f0-9]{40}$/i.test(sha)) throw fail('A valid Git blob SHA is required.');
      const result = await gh(token, `/repos/${rp}/git/blobs/${sha}`);
      return res.json({ blob: { sha: result.data.sha, encoding: result.data.encoding, content: result.data.content } });
    }

    if (route === 'tree' && req.method === 'GET') {
      const branch = String(req.query.ref || 'main');
      const ref = await gh(token, `/repos/${rp}/git/ref/heads/${encodeURIComponent(branch)}`);
      const commit = await gh(token, `/repos/${rp}/git/commits/${ref.data.object.sha}`);
      const tree = await gh(token, `/repos/${rp}/git/trees/${commit.data.tree.sha}?recursive=1`);
      if (tree.data.truncated) throw fail('Repository tree is too large to safely perform this folder operation.', 413);
      return res.json({ tree: (tree.data.tree || []).filter((item: any) => item.type === 'blob' || item.type === 'commit').map((item: any) => ({
        path: item.path, sha: item.sha, size: item.size, type: item.type, mode: item.mode
      })) });
    }

    return res.status(404).json({ error: 'API route not found.', route, method: req.method });
  } catch (e: any) {
    return sendError(res, e);
  }
}
