import { useEffect, useMemo, useState } from 'react';
import JSZip from 'jszip';
import {
  Activity, BookOpen, Boxes, ChevronRight, ExternalLink, File, FilePlus2,
  Folder, File as FileIcon, FolderPlus, FilePenLine, Trash2, GitBranch, GitPullRequest, Github, LayoutDashboard, LoaderCircle,
  LockKeyhole, LogOut, Menu, Plus, RefreshCw, ShieldCheck, Upload, Workflow, X, Zap
} from 'lucide-react';
import { supabase } from './supabase';
import GitAutomation from './GitAutomation';
import './git-automation.css';

type Account = { id:string; login:string; name:string|null; avatar_url:string; profile_url:string; account_type:string; scopes:string[] };
type Repo = { id:number; name:string; full_name:string; description:string|null; private:boolean; html_url:string; language:string|null; stargazers_count:number; updated_at:string; default_branch:string; archived?:boolean };
type Entry = { name:string; path:string; type:'file'|'dir'; sha?:string; size?:number; download_url?:string };
const nav = [
  ['Overview',LayoutDashboard],['Accounts',Github],['Repositories',BookOpen],
  ['Branches',GitBranch],['File manager',Folder],['Git Manager',GitBranch],
  ['Pull requests',GitPullRequest],['Actions',Workflow],['Automation Center',Workflow],['Activity',Activity]
] as const;

async function api(path:string, init:RequestInit={}) {
  const {data} = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Please sign in again.');
  const res = await fetch(path, {
    ...init,
    headers: { 'Content-Type':'application/json', Authorization:`Bearer ${token}`, ...(init.headers||{}) }
  });
  const body = await res.json().catch(()=>({}));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}
const json = (method:string, body:unknown):RequestInit => ({ method, body:JSON.stringify(body) });

export default function App() {
  const [session,setSession] = useState<any>(null);
  const [boot,setBoot] = useState(true);
  const [email,setEmail] = useState('');
  const [password,setPassword] = useState('');
  const [authBusy,setAuthBusy] = useState(false);
  const [notice,setNotice] = useState('');
  const [section,setSection] = useState('Overview');
  const [accounts,setAccounts] = useState<Account[]>([]);
  const [repos,setRepos] = useState<Repo[]>([]);
  const [selected,setSelected] = useState('');
  const [repo,setRepo] = useState('');
  const [rows,setRows] = useState<any[]>([]);
  const [busy,setBusy] = useState(false);
  const [mobile,setMobile] = useState(false);
  const [modal,setModal] = useState<'connect'|'createRepo'|'editRepo'|'file'|null>(null);
  const [form,setForm] = useState({name:'',description:'',private:true,path:'',content:'',message:'Update via GitHub Control Center'});
  const [folder,setFolder] = useState('');
  const [branch,setBranch] = useState('main');
  const [branchOptions,setBranchOptions] = useState<string[]>([]);
  const [fileEntries,setFileEntries] = useState<Entry[]>([]);
  const [currentFile,setCurrentFile] = useState('');
  const [zipBusy,setZipBusy] = useState(false);
  const [zipMode,setZipMode] = useState<'auto'|'keep'|'strip'>('auto');
  const [zipFile,setZipFile] = useState<File|null>(null);
  const [zipPreview,setZipPreview] = useState<{files:number;folders:number;paths:string[];root:string|null}|null>(null);

  useEffect(()=>{
    supabase.auth.getSession().then(({data})=>{setSession(data.session);setBoot(false)});
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_e,s)=>setSession(s));
    return ()=>subscription.unsubscribe();
  },[]);
  useEffect(()=>{ if(session) refresh(); },[session]);

  async function refresh() {
    setBusy(true);
    try {
      const d=await api('/api/github/accounts');
      setAccounts(d.accounts||[]);
      if(!selected && d.accounts?.[0]) setSelected(d.accounts[0].id);
    } catch(e:any) { setNotice(e.message); }
    finally { setBusy(false); }
  }
  async function signIn(e:React.FormEvent) {
    e.preventDefault(); setAuthBusy(true); setNotice('');
    try { const {error}=await supabase.auth.signInWithPassword({email,password}); if(error) throw error; }
    catch(e:any){setNotice(e.message)} finally{setAuthBusy(false)}
  }
  async function signUp() {
    setAuthBusy(true);
    try { const {error}=await supabase.auth.signUp({email,password}); if(error) throw error; setNotice('Check your email to confirm your account.'); }
    catch(e:any){setNotice(e.message)} finally{setAuthBusy(false)}
  }
  async function connect() {
    try { const d=await api('/api/github/connect',{method:'POST'}); location.assign(d.authorizationUrl); }
    catch(e:any){setNotice(e.message)}
  }
  async function disconnect(a:Account) {
    if(!confirm(`Disconnect @${a.login}? The GitHub token will be revoked.`)) return;
    try { await api(`/api/github/accounts/${a.id}`,{method:'DELETE'}); setAccounts(v=>v.filter(x=>x.id!==a.id)); setNotice(`@${a.login} disconnected.`); }
    catch(e:any){setNotice(e.message)}
  }
  async function loadRepos() {
    if(!selected) return;
    setBusy(true);
    try {
      const d=await api(`/api/github/repositories?accountId=${selected}`);
      const list=d.repositories||[];
      setRepos(list); setRows(list);
      setRepo(current => list.some((item:Repo)=>item.full_name===current) ? current : (list[0]?.full_name || ''));
    }
    catch(e:any){setNotice(e.message)} finally{setBusy(false)}
  }
  useEffect(()=>{ if(session && selected) loadRepos(); },[session,selected]);
  useEffect(()=>{
    const activeRepo=repos.find(item=>item.full_name===repo);
    if(activeRepo?.default_branch) setBranch(activeRepo.default_branch);
    setFolder('');
  },[repo,repos]);
  useEffect(()=>{
    if(!session||!selected||!repo) { setBranchOptions([]); return; }
    let active=true;
    api(`/api/github/branches?accountId=${selected}&repository=${encodeURIComponent(repo)}`)
      .then(d=>{
        if(!active) return;
        const names=(d.branches||[]).map((item:any)=>item.name).filter(Boolean);
        setBranchOptions(names);
        const preferred=repos.find(item=>item.full_name===repo)?.default_branch||names[0]||'main';
        setBranch(current=>names.includes(current)?current:preferred);
      })
      .catch(e=>{if(active)setNotice(e.message)});
    return ()=>{active=false};
  },[session,selected,repo,repos]);

  async function loadRows() {
    if(!selected) return;
    setBusy(true); setNotice('');
    try {
      if(section==='Repositories') { await loadRepos(); return; }
      if(section==='Branches'||section==='Pull requests'||section==='Actions') {
        if(!repo) throw new Error('Choose a repository first.');
        const endpoint=section==='Branches'?'branches':section==='Pull requests'?'pulls':'actions';
        const d=await api(`/api/github/${endpoint}?accountId=${selected}&repository=${encodeURIComponent(repo)}`);
        setRows(d.branches||d.pullRequests||d.runs||[]);
      }
      if(section==='File manager') await loadFiles();
    } catch(e:any){setNotice(e.message)} finally{setBusy(false)}
  }
  useEffect(()=>{ if(session && selected && ['Repositories','Branches','Pull requests','Actions','File manager'].includes(section)) loadRows(); },[section,selected,repo]);
  async function loadFiles(path='') {
    if(!selected||!repo) return;
    const d=await api(`/api/github/files?accountId=${selected}&repository=${encodeURIComponent(repo)}&path=${encodeURIComponent(path)}&ref=${encodeURIComponent(branch)}`);
    const list=Array.isArray(d.files)?d.files:[d.files];
    setFolder(path); setFileEntries(list.filter(Boolean).filter((x:any)=>x.name!=='.gitkeep').map((x:any)=>({name:x.name,path:x.path,type:x.type==='dir'?'dir':'file',sha:x.sha,size:x.size,download_url:x.download_url})));
  }
  async function openFile(path:string) {
    try {
      const d=await api(`/api/github/file?accountId=${selected}&repository=${encodeURIComponent(repo)}&path=${encodeURIComponent(path)}&ref=${encodeURIComponent(branch)}`);
      const raw=d.file?.content||'';
      let content=raw;
      if(d.file?.encoding==='base64') {
        const bytes=Uint8Array.from(atob(raw.replace(/\n/g,'')),c=>c.charCodeAt(0));
        try { content=new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
        catch { throw new Error('This is a binary file. Use ZIP upload, move, or delete; the inline editor is for text files.'); }
      }
      setCurrentFile(path); setForm(v=>({...v,path,content,message:`Update ${path}`})); setModal('file');
    } catch(e:any){setNotice(e.message)}
  }
  async function saveFile() {
    try {
      await api(`/api/github/files?accountId=${selected}&repository=${encodeURIComponent(repo)}`,json('POST',{
        branch, message:form.message, files:[{path:form.path,content:form.content}]
      }));
      setModal(null); setNotice('File committed successfully.'); await loadFiles(folder);
    } catch(e:any){setNotice(e.message)}
  }
  async function buildZipPreview(file:File, mode: 'auto'|'keep'|'strip' = zipMode) {
    try {
      const zip=await JSZip.loadAsync(file, { checkCRC32:true });
      const all=Object.values(zip.files);
      if(all.length>2000) throw new Error('This ZIP contains too many entries. Split it into smaller ZIP files.');
      const paths=all.map(f=>f.name.replace(/^\/+/, '').replace(/\\/g,'/').replace(/\/+$/,'')).filter(Boolean);
      const firstParts=paths.map(p=>p.split('/')[0]).filter(Boolean);
      const oneRoot=paths.length>0 && firstParts.every(p=>p===firstParts[0]) && paths.some(p=>p.includes('/')) && paths.every(p=>p===firstParts[0]||p.startsWith(`${firstParts[0]}/`));
      const stripRoot=mode==='strip' ? oneRoot : mode==='keep' ? false : oneRoot;
      const clean=(raw:string)=>{let p=raw.replace(/^\/+/, '').replace(/\\/g,'/'); if(stripRoot && oneRoot) p=p.slice(firstParts[0].length+1); return p.replace(/\/+$/,'');};
      const files=all.filter(f=>!f.dir).map(f=>clean(f.name)).filter(Boolean);
      const folders=all.filter(f=>f.dir).map(f=>clean(f.name)).filter(Boolean);
      setZipPreview({files:files.length,folders:folders.length,paths:[...folders.slice(0,8).map(p=>p+'/'),...files.slice(0,12)],root:oneRoot?firstParts[0]:null});
    } catch(e:any) { setZipFile(null); setZipPreview(null); setNotice(`Could not read ZIP: ${e.message}`); }
  }

  async function selectZip(file?:File) {
    if(!file) return;
    if(!selected || !repo) { setNotice('Choose a GitHub account and repository before selecting a ZIP.'); return; }
    setZipFile(file); setZipPreview(null); setNotice('');
    await buildZipPreview(file, zipMode);
  }

  async function uploadZip(file?:File) {
    if(!file||!selected||!repo) return;
    setZipBusy(true); setNotice('');
    let completedBatches=0;
    try {
      const zip=await JSZip.loadAsync(file, { checkCRC32:true });
      const all=Object.values(zip.files);
      if(all.length>2000) throw new Error('This ZIP contains too many entries. Split it into smaller ZIP files.');
      const fileEntries=all.filter(f=>!f.dir);
      const uncompressedBytes=fileEntries.reduce((sum:number,entry:any)=>sum+Number(entry._data?.uncompressedSize||0),0);
      if(uncompressedBytes>100*1024*1024) throw new Error('This ZIP expands beyond the 100 MB upload safety limit. Split it into smaller ZIP files.');
      const dirEntries=all.filter(f=>f.dir);
      const paths=all.map(f=>f.name.replace(/^\/+/, '').replace(/\\/g,'/').replace(/\/+$/,'')).filter(Boolean);
      const firstParts=paths.map(p=>p.split('/')[0]).filter(Boolean);
      const oneRoot=paths.length>0 && firstParts.every(p=>p===firstParts[0]) && paths.some(p=>p.includes('/')) && paths.every(p=>p===firstParts[0]||p.startsWith(`${firstParts[0]}/`));
      const stripRoot=zipMode==='strip' ? oneRoot : zipMode==='keep' ? false : oneRoot;
      if(zipMode==='strip' && !oneRoot) throw new Error('This ZIP does not contain one common outer folder to remove.');
      const cleanPath=(raw:string) => {
        let path=raw.replace(/^\/+/, '').replace(/\\/g,'/');
        if(stripRoot) path=path.slice(firstParts[0].length+1);
        path=path.replace(/\/+$/,'');
        if(!path || /^[A-Za-z]:\//.test(path) || path.split('/').some(part=>part==='.'||part==='..')) return '';
        return path;
      };
      const filesToCommit:{path:string;contentBase64:string;encoding:'base64'}[]=[];
      for(const entry of fileEntries) {
        const path=cleanPath(entry.name);
        if(!path) continue;
        const contentBase64=await entry.async('base64');
        if(contentBase64.length>2_400_000) throw new Error(`File is too large for a safe browser upload: ${path}. Split this ZIP into smaller uploads.`);
        filesToCommit.push({path,contentBase64,encoding:'base64'});
      }
      // Git does not track empty directories; create .gitkeep placeholders for them.
      for(const entry of dirEntries) {
        const path=cleanPath(entry.name);
        if(!path) continue;
        const placeholder=`${path}/.gitkeep`;
        if(!filesToCommit.some(f=>f.path.startsWith(`${path}/`))) {
          filesToCommit.push({path:placeholder,contentBase64:'',encoding:'base64'});
        }
      }
      if(!filesToCommit.length) throw new Error('The ZIP contains no files or folders to upload.');
      const duplicateCheck=new Set<string>();
      for(const f of filesToCommit) {
        if(duplicateCheck.has(f.path)) throw new Error(`Duplicate ZIP path: ${f.path}`);
        duplicateCheck.add(f.path);
      }
      // Keep each JSON request comfortably below Vercel's request-body limit.
      const batches: typeof filesToCommit[]=[];
      let current: typeof filesToCommit=[]; let bytes=0;
      for(const item of filesToCommit) {
        const size=item.contentBase64.length+item.path.length+160;
        if(current.length && (bytes+size>3_000_000 || current.length>=20)) { batches.push(current); current=[]; bytes=0; }
        current.push(item); bytes+=size;
      }
      if(current.length) batches.push(current);
      for(let i=0;i<batches.length;i++) {
        await api(`/api/github/files?accountId=${selected}&repository=${encodeURIComponent(repo)}`,json('POST',{
          branch,message:`Upload ZIP: ${file.name} (${i+1}/${batches.length})`,files:batches[i]
        }));
        completedBatches++;
      }
      setNotice(`${filesToCommit.length} files uploaded. ${stripRoot?'The single outer folder was removed.':'Folder structure was preserved.'} Binary files are supported.`);
      setZipFile(null); setZipPreview(null);
      await loadFiles(folder);
    } catch(e:any){setNotice(`${e.message}${completedBatches?` Partial upload: ${completedBatches} batch(es) were committed; inspect the repository before retrying.`:''}`)}
    finally{setZipBusy(false)}
  }

  async function createFolder() {
    const name=window.prompt('New folder name (or relative path):');
    if(!name?.trim()||!selected||!repo) return;
    const path=[folder,name.trim()].filter(Boolean).join('/').replace(/\\/g,'/');
    if(path.split('/').some(part=>!part||part==='.'||part==='..')) { setNotice('Enter a valid folder path.'); return; }
    try {
      await api(`/api/github/files?accountId=${selected}&repository=${encodeURIComponent(repo)}`,json('POST',{
        branch,message:`Create folder ${path}`,files:[{path:`${path}/.gitkeep`,content:''}]
      }));
      setNotice(`Folder ${path} created.`); await loadFiles(folder);
    } catch(e:any){setNotice(e.message)}
  }

  async function deleteEntry(entry:Entry) {
    if(!window.confirm(`Delete ${entry.type==='dir'?'folder and all its contents':'file'} "${entry.path}"? This creates a Git commit.`)) return;
    try {
      let paths=[entry.path];
      if(entry.type==='dir') {
        const d=await api(`/api/github/tree?accountId=${selected}&repository=${encodeURIComponent(repo)}&ref=${encodeURIComponent(branch)}`);
        const descendants=(d.tree||[]).filter((x:any)=>x.path.startsWith(`${entry.path}/`));
        if(descendants.some((item:any)=>item.type==='commit')) throw new Error('This folder contains a Git submodule. Remove the submodule manually before deleting the folder.');
        paths=descendants.map((x:any)=>x.path);
      }
      if(!paths.length) { setNotice('This folder has no tracked files.'); return; }
      if(paths.length>100) throw new Error('This folder contains more than 100 tracked files. Delete smaller subfolders separately.');
      await api(`/api/github/files?accountId=${selected}&repository=${encodeURIComponent(repo)}`,json('POST',{
        branch,message:`Delete ${entry.path}`,deletePaths:paths
      }));
      setNotice(`${entry.type==='dir'?'Folder':'File'} deleted (${paths.length} tracked file${paths.length===1?'':'s'}).`);
      await loadFiles(folder);
    } catch(e:any){setNotice(e.message)}
  }

  async function moveEntry(entry:Entry) {
    const target=window.prompt(`Move or rename "${entry.path}" to this repository path:`,entry.path);
    if(!target?.trim()||target.trim()===entry.path) return;
    const newPath=target.trim().replace(/^\/+/, '').replace(/\\/g,'/');
    if(newPath.split('/').some(part=>!part||part==='.'||part==='..')) { setNotice('Enter a valid repository path.'); return; }
    try {
      const tree=await api(`/api/github/tree?accountId=${selected}&repository=${encodeURIComponent(repo)}&ref=${encodeURIComponent(branch)}`);
      const candidates=entry.type==='dir'
        ? (tree.tree||[]).filter((x:any)=>x.path.startsWith(`${entry.path}/`))
        : (tree.tree||[]).filter((x:any)=>x.path===entry.path);
      if(entry.type==='dir' && newPath.startsWith(`${entry.path}/`)) throw new Error('A folder cannot be moved inside itself.');
      const existingPaths=new Set((tree.tree||[]).map((x:any)=>x.path));
      const collisions=candidates.map((x:any)=>entry.type==='dir'?`${newPath}${x.path.slice(entry.path.length)}`:newPath).filter((x:string)=>existingPaths.has(x)&&!candidates.some((c:any)=>c.path===x));
      if(collisions.length && !window.confirm(`${collisions.length} destination path(s) already exist. Overwrite them?`)) return;
      if(!candidates.length) throw new Error('No tracked files found to move.');
      if(candidates.some((item:any)=>item.type!=='blob')) throw new Error('Moving Git submodules is not supported by the folder manager.');
      if(candidates.length*2>100) throw new Error('This move contains too many files for one safe commit (maximum 50).');
      const moved=[];
      for(const item of candidates) {
        const blob=await api(`/api/github/blob?accountId=${selected}&repository=${encodeURIComponent(repo)}&sha=${item.sha}`);
        if(blob.blob?.encoding!=='base64') throw new Error(`Could not safely read ${item.path} as binary data.`);
        const suffix=entry.type==='dir'?item.path.slice(entry.path.length):'';
        moved.push({path:`${newPath}${suffix}`,contentBase64:String(blob.blob.content||'').replace(/\n/g,''),encoding:'base64',mode:item.mode});
      }
      if(moved.reduce((sum:any,item:any)=>sum+item.contentBase64.length+item.path.length+160,0)>3_000_000) throw new Error('This move is too large for one safe commit. Move fewer or smaller files at a time.');
      const oldPaths=candidates.map((x:any)=>x.path);
      await api(`/api/github/files?accountId=${selected}&repository=${encodeURIComponent(repo)}`,json('POST',{
        branch,message:`Move ${entry.path} to ${newPath}`,files:moved,deletePaths:oldPaths
      }));
      setNotice(`${entry.type==='dir'?'Folder':'File'} moved to ${newPath}.`); await loadFiles(folder);
    } catch(e:any){setNotice(e.message)}
  }

  async function createRepo() {
    try {
      const d=await api(`/api/github/repository?accountId=${selected}`,json('POST',form));
      setModal(null); setNotice(`Repository ${d.repository?.full_name||form.name} created.`); await loadRepos();
    } catch(e:any){setNotice(e.message)}
  }
  async function editRepo() {
    try {
      await api(`/api/github/repository?accountId=${selected}&repository=${encodeURIComponent(repo)}`,json('PATCH',{
        name:form.name||undefined,description:form.description,private:form.private
      }));
      setModal(null); setNotice('Repository settings updated.'); await loadRepos();
    } catch(e:any){setNotice(e.message)}
  }
  const active=accounts.find(a=>a.id===selected);
  const initials=useMemo(()=>session?.user?.email?.slice(0,1).toUpperCase()||'U',[session]);
  if(boot) return <div className="boot"><Github size={32}/><span>INITIALIZING CONTROL PLANE</span></div>;
  if(!session) return <main className="login"><div className="login-card">
    <Brand/><div className="eyebrow">● PRIVATE WORKSPACE</div><h1>One console.<br/><em>Every account.</em></h1>
    <p>Manage your GitHub identities, repositories, files and automation from one workspace.</p>
    <form onSubmit={signIn}><input type="email" placeholder="Email address" value={email} onChange={e=>setEmail(e.target.value)} required/><input type="password" placeholder="Password" value={password} onChange={e=>setPassword(e.target.value)} required minLength={6}/><button className="primary" disabled={authBusy}><LockKeyhole size={17}/>{authBusy?'Please wait…':'Sign in to your workspace'}</button></form>
    <button className="signup" onClick={signUp} disabled={authBusy}>Create workspace account</button>{notice&&<div className="notice">{notice}</div>}<footer><ShieldCheck size={14}/> Protected workspace · Private by default</footer>
  </div></main>;

  return <div className="shell">
    <aside className={`sidebar ${mobile?'open':''}`}>
      <Brand/><div className="workspace"><b>CC</b><div><strong>Personal workspace</strong><small>Owner access</small></div></div>
      <label>WORKSPACE</label><nav>{nav.map(([name,Icon])=><button key={name} className={section===name?'selected':''} onClick={()=>{setSection(name);setMobile(false)}}><Icon size={17}/>{name}</button>)}</nav>
      <label className="identity-label">CONNECTED IDENTITIES <button onClick={()=>setModal('connect')}><Plus size={14}/></button></label>
      <div className="identities">{accounts.map(a=><button key={a.id} onClick={()=>{setSelected(a.id);setSection('Accounts')}}><img src={a.avatar_url}/>@{a.login}<i/></button>)}{!accounts.length&&<small>No GitHub accounts connected yet.</small>}</div>
      <div className="side-bottom"><div className="security"><ShieldCheck/><div><b>Security first</b><small>Tokens stay server-side.</small></div></div>
        <div className="profile"><span>{initials}</span><div><b>{session.user.email}</b><small>Workspace owner</small></div><button onClick={()=>supabase.auth.signOut()}><LogOut size={16}/></button></div>
      </div>
    </aside>
    <main className="main">
      <header><button className="hamb" onClick={()=>setMobile(true)}><Menu/></button><span>Workspace / <b>{section}</b></span><div className="right"><i/> PRIVATE MODE <button onClick={refresh}><RefreshCw size={15}/></button></div></header>
      <div className="content">
        <div className="heading"><div><div className="eyebrow">— CONTROL CENTER / 01</div><h1>{section==='Overview'?'Your GitHub universe.':section+'.'}</h1><p>All your identities, repositories and developer activity — in one place.</p></div>
          <div className="actions"><button className="secondary" onClick={refresh}><RefreshCw size={15}/> Refresh</button><button className="primary" onClick={()=>setModal('connect')}><Plus size={16}/> Connect account</button></div>
        </div>
        {notice&&<div className="notice">{notice}<button onClick={()=>setNotice('')}><X size={14}/></button></div>}
        {section==='Overview'&&<><section className="hero"><div className="hero-copy"><div className="eyebrow"><Zap size={13}/> YOUR DEVELOPER COMMAND CENTER</div><h2>Many accounts.<br/><em>One source of control.</em></h2><p>Switch GitHub identities, manage repositories and edit project files without juggling browser sessions.</p><button className="secondary" onClick={()=>setModal('connect')}>Add an identity →</button></div><div className="hero-orbit"><Github size={60}/></div></section>
          <div className="metrics"><article><small>CONNECTED ACCOUNTS</small><strong>{accounts.length}</strong><span>GitHub identities linked</span></article><article><small>REPOSITORIES</small><strong>{repos.length||'—'}</strong><span>Loaded for active account</span></article><article><small>ACTIVE IDENTITY</small><strong className="metric-name">{active?`@${active.login}`:'—'}</strong><span>Selected GitHub account</span></article><article><small>MANAGEMENT MODULES</small><strong>07</strong><span>Accounts, repos, files, Git, PRs, Actions, automation</span></article></div>
          <section className="panel"><PanelHead title="Connected accounts" eyebrow="IDENTITY MANAGEMENT"/>{accounts.length?accounts.map(a=><div className="account" key={a.id}><img src={a.avatar_url}/><div><b>{a.name||a.login}</b><small>@{a.login} · {a.account_type}</small></div><a href={a.profile_url} target="_blank" rel="noreferrer">Profile <ExternalLink size={13}/></a><button className="danger" onClick={()=>disconnect(a)}>Disconnect</button></div>):<Empty text="Connect a GitHub identity to begin."/>}</section></>}
        {section==='Accounts'&&<section className="panel"><PanelHead title="Connected identities" eyebrow="ACCOUNT SWITCHER"/>{accounts.map(a=><div className="account" key={a.id}><img src={a.avatar_url}/><div><b>@{a.login}</b><small>{a.scopes?.join(', ')}</small></div><button className="secondary" onClick={()=>{setSelected(a.id);setSection('Repositories')}}>Use account</button><button className="danger" onClick={()=>disconnect(a)}>Disconnect</button></div>)}</section>}
        {['Git Manager','Automation Center'].includes(section)?<div className="advanced-module">
          <div className="panel-head"><div><small>LIVE GITHUB DATA</small><h3>{section}</h3></div><div className="tools">
            <select value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Choose account</option>{accounts.map(a=><option key={a.id} value={a.id}>@{a.login}</option>)}</select>
            <select value={repo} onChange={e=>setRepo(e.target.value)}><option value="">Choose repository</option>{repos.map(r=><option key={r.id} value={r.full_name}>{r.full_name}</option>)}</select>
            <button className="secondary" onClick={loadRepos}><RefreshCw size={14}/> Reload repositories</button>
          </div></div>
          <GitAutomation section={section as 'Git Manager'|'Automation Center'} accountId={selected} repository={repo} branch={branch} request={api} onBranchChange={setBranch} onBranchesChange={setBranchOptions} onNotice={setNotice}/>
        </div>:section!=='Overview'&&section!=='Accounts'&&<section className="panel">
          <div className="panel-head"><div><small>LIVE GITHUB DATA</small><h3>{section}</h3></div><div className="tools">
            <select value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Choose account</option>{accounts.map(a=><option key={a.id} value={a.id}>@{a.login}</option>)}</select>
            {['Branches','File manager','Pull requests','Actions','Git Manager','Automation Center'].includes(section)&&<select value={repo} onChange={e=>setRepo(e.target.value)}><option value="">Choose repository</option>{repos.map(r=><option key={r.id} value={r.full_name}>{r.full_name}</option>)}</select>}
            {section==='Repositories'&&<button className="primary" onClick={()=>{setForm({name:'',description:'',private:true,path:'',content:'',message:'Initial commit'});setModal('createRepo')}}><Plus size={14}/> New repository</button>}
            <button className="secondary" onClick={loadRows}><RefreshCw size={14}/> Reload</button>
          </div></div>
          {busy?<Empty text="Loading GitHub data…"/>:
          section==='Repositories'?<>{rows.map((r:Repo)=><div className="data-row" key={r.id}><div><b>{r.full_name}</b><small>{r.description||'No description'} · {r.private?'Private':'Public'} · {r.language||'No language'} {r.archived?'· Archived':''}</small></div><button className="secondary" onClick={()=>{setRepo(r.full_name);setForm({name:r.name,description:r.description||'',private:r.private,path:'',content:'',message:'Update repository'});setModal('editRepo')}}>Edit</button><a href={r.html_url} target="_blank" rel="noreferrer">Open <ExternalLink size={12}/></a></div>)}{!rows.length&&<Empty text="No repositories found for this account."/>}</>:
          section==='File manager'?<div className="file-manager">
            <div className="file-toolbar"><button className="crumb" onClick={()=>loadFiles('')}>ROOT</button>{folder.split('/').filter(Boolean).map((part,index,parts)=>{const path=parts.slice(0,index+1).join('/');return <span className="crumb-part" key={path}><ChevronRight size={13}/><button className="crumb" onClick={()=>loadFiles(path)}>{part}</button></span>})}<span className="grow"/><select aria-label="Target branch" value={branch} onChange={e=>setBranch(e.target.value)}>{branchOptions.map(name=><option key={name} value={name}>{name}</option>)}</select><select aria-label="ZIP root folder handling" value={zipMode} onChange={e=>{const mode=e.target.value as 'auto'|'keep'|'strip';setZipMode(mode);if(zipFile)void buildZipPreview(zipFile,mode);}} title="How to handle a single outer ZIP folder"><option value="auto">Auto folder handling</option><option value="keep">Keep ZIP root folder</option><option value="strip">Remove ZIP root folder</option></select><label className="upload-btn"><Upload size={14}/>{zipBusy?'Uploading…':'Upload ZIP'}<input type="file" accept=".zip,application/zip" disabled={zipBusy||!repo} onChange={e=>{const file=e.target.files?.[0];e.target.value='';void selectZip(file);}}/></label><button className="secondary" onClick={createFolder}><FolderPlus size={14}/> New folder</button><button className="primary" onClick={()=>{setCurrentFile('');setForm({name:'',description:'',private:true,path:folder?folder+'/':'',content:'',message:'Add file'});setModal('file')}}><FilePlus2 size={14}/> New file</button></div>
            {zipFile&&<div className="zip-preview">
             <div className="zip-preview-head"><div><small>ZIP READY TO UPLOAD</small><b>{zipFile.name}</b><span>{(zipFile.size/1024/1024).toFixed(2)} MB · {zipPreview?`${zipPreview.files} files, ${zipPreview.folders} folders`:'Reading archive…'}</span></div><button className="file-action" title="Cancel ZIP selection" onClick={()=>{setZipFile(null);setZipPreview(null);}} disabled={zipBusy}><X size={16}/></button></div>
             {zipPreview&&<><div className="zip-preview-list">{zipPreview.root&&<small>Detected root folder: <b>{zipPreview.root}/</b></small>}{zipPreview.paths.map(path=><code key={path}>{path}</code>)}{zipPreview.paths.length===0&&<small>No files found in this archive.</small>}</div>
             <div className="zip-preview-actions"><button className="secondary" onClick={()=>{setZipFile(null);setZipPreview(null);}} disabled={zipBusy}>Cancel</button><button className="primary" onClick={()=>void uploadZip(zipFile)} disabled={zipBusy||!selected||!repo||zipPreview.files+zipPreview.folders===0}>{zipBusy?<><LoaderCircle size={14} className="spin"/> Uploading…</>:<><Upload size={14}/> Upload to GitHub</>}</button></div></>}
           </div>}
           {fileEntries.map(f=><div className="file-entry-wrap" key={f.path}><button className="file-entry" onClick={()=>f.type==='dir'?loadFiles(f.path):openFile(f.path)}>{f.type==='dir'?<Folder size={16}/>:<FileIcon size={16}/>}<span>{f.name}</span><small>{f.type==='dir'?'Folder':`${Math.max(1,Math.round((f.size||0)/1024))} KB`}</small><ChevronRight size={13}/></button><button className="file-action" title="Rename or move" onClick={()=>moveEntry(f)}><FilePenLine size={14}/></button><button className="file-action danger-icon" title="Delete" onClick={()=>deleteEntry(f)}><Trash2 size={14}/></button></div>)}
            {!fileEntries.length&&<Empty text="This folder is empty, or select a repository to browse its files."/>}
          </div>:
          section==='Branches'?<>{rows.map((r:any)=><div className="data-row" key={r.name}><div><b>{r.name}</b><small>{r.protected?'Protected':'Unprotected'} · {r.commitSha?.slice(0,10)}</small></div></div>)}{!rows.length&&<Empty text="Choose a repository to view branches."/>}</>:
          <>{rows.map((r:any)=><div className="data-row" key={r.id||r.name}><div><b>{r.title||r.name||r.display_title||r.name_with_owner}</b><small>{r.state||r.status||r.conclusion||r.language||''}</small></div>{(r.html_url||r.html_url) && <a href={r.html_url} target="_blank" rel="noreferrer">Open <ExternalLink size={12}/></a>}</div>)}{!rows.length&&<Empty text="Choose a repository and reload to view data."/>}</>}
        </section>}
        <footer className="page-foot">GITHUB CONTROL CENTER <span>SUPABASE AUTH · VERCEL FUNCTIONS · ENCRYPTED TOKENS</span></footer>
      </div>
    </main>
    {modal&&<div className="backdrop" onClick={()=>setModal(null)}><section className="modal" onClick={e=>e.stopPropagation()}><button className="close" onClick={()=>setModal(null)}><X/></button>
      {modal==='connect'?<><div className="modal-icon"><Github/></div><div className="eyebrow">GITHUB INTEGRATION</div><h2>Connect an identity.</h2><p>Authorize GitHub to access repositories, branches, pull requests and Actions. Tokens remain encrypted server-side.</p><div className="permission"><ShieldCheck/><div><b>Permission transparency</b><small>Permissions are controlled by your GitHub OAuth App.</small></div></div><button className="primary full" onClick={connect}><Github size={17}/> Continue with GitHub</button></>:
      modal==='createRepo'?<><div className="eyebrow">REPOSITORY MANAGER</div><h2>Create repository</h2><input placeholder="Repository name" value={form.name} onChange={e=>setForm(v=>({...v,name:e.target.value}))}/><textarea placeholder="Description" value={form.description} onChange={e=>setForm(v=>({...v,description:e.target.value}))}/><label className="check"><input type="checkbox" checked={form.private} onChange={e=>setForm(v=>({...v,private:e.target.checked}))}/> Private repository</label><button className="primary full" onClick={createRepo} disabled={!form.name.trim()}>Create repository</button></>:
      modal==='editRepo'?<><div className="eyebrow">REPOSITORY SETTINGS</div><h2>Edit repository</h2><input placeholder="Repository name" value={form.name} onChange={e=>setForm(v=>({...v,name:e.target.value}))}/><textarea placeholder="Description" value={form.description} onChange={e=>setForm(v=>({...v,description:e.target.value}))}/><label className="check"><input type="checkbox" checked={form.private} onChange={e=>setForm(v=>({...v,private:e.target.checked}))}/> Private repository</label><button className="primary full" onClick={editRepo}>Save repository settings</button></>:
      <><div className="eyebrow">FILE EDITOR · {branch}</div><h2>{currentFile?'Edit file':'Create file'}</h2><input placeholder="Path e.g. src/App.tsx" value={form.path} onChange={e=>setForm(v=>({...v,path:e.target.value}))}/><textarea className="code-input" placeholder="File content" value={form.content} onChange={e=>setForm(v=>({...v,content:e.target.value}))}/><input placeholder="Commit message" value={form.message} onChange={e=>setForm(v=>({...v,message:e.target.value}))}/><button className="primary full" onClick={saveFile} disabled={!form.path.trim()}>Commit file</button></>}
    </section></div>}
  </div>;
}
function Brand(){return <div className="brand"><span className="brand-icon"><Github/></span><div><b>GITHUB<span>CONTROL</span></b><small>MULTI-ACCOUNT CONSOLE</small></div><button className="mobile-x"><X/></button></div>}
function PanelHead({title,eyebrow}:{title:string;eyebrow:string}){return <div className="panel-head"><div><small>{eyebrow}</small><h3>{title}</h3></div></div>}
function Empty({text}:{text:string}){return <div className="empty"><Boxes size={27}/><p>{text}</p></div>}
