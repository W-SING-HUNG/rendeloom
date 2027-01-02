import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';
import {join, resolve} from 'node:path';
import {lstat, mkdir, readFile, rmdir, stat} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {privateDataPath} from '../project/server/private-path.mjs';

const root = fileURLToPath(new URL('../project/', import.meta.url));
const project = new URL('../project/', import.meta.url);
const defaultDb = join(root, 'data', 'rendeloom.sqlite');
const usage = [
  'node tools/workspace.mjs start [--port 3000] [--database EXISTING.sqlite]',
  'node tools/workspace.mjs doctor',
  'node tools/workspace.mjs backup NEW.sqlite [--database EXISTING.sqlite]',
  'node tools/workspace.mjs check SNAPSHOT.sqlite',
  'node tools/workspace.mjs restore-copy SNAPSHOT.sqlite NEW_DIRECTORY',
].join('\n');
async function privatePath(path) {
  const full = resolve(path);
  await privateDataPath(full);
  return full;
}
async function existingFile(path) {
  const s = await lstat(path);
  if (!s.isFile() || s.isSymbolicLink()) throw Error('Choose a regular SQLite file.');
}
function snapshot(action, file, database) {
  const env = {...process.env};
  if (database) env.DATABASE_PATH = database;
  const result = spawnSync(process.execPath, [join(root,'scripts','backup.mjs'),action,file], {cwd:root, env, stdio:'inherit'});
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error('Snapshot operation did not complete.');
}
try {
  const {values:v,positionals:p} = parseArgs({allowPositionals:true,options:{
    port:{type:'string'},database:{type:'string'},help:{type:'boolean',short:'h'}
  }});
  if (v.help || p.length===0) {console.log(usage);}
  else {
    if (Number(process.versions.node.split('.')[0]) !== 24) throw Error('Install Node.js 24 from https://nodejs.org/en/download.');
    if(process.platform!=='win32') process.umask(0o077);
    const [action, ...rest] = p;
    if (v.port!==undefined && action!=='start' || v.database!==undefined && !['backup','start'].includes(action)) throw Error(usage);
    let db = defaultDb;
    if (v.database !== undefined) {
      if(!v.database.trim()) throw Error('Pass an existing database filename.');
      db=await privatePath(v.database); await existingFile(db);
    }
    if (action==='doctor' && !rest.length) {
      const {DatabaseSync}=await import('node:sqlite');
      const memory=new DatabaseSync(':memory:');try{memory.prepare('SELECT 1').get();}finally{memory.close();}
      for(const file of ['server/start.mjs','scripts/backup.mjs','scripts/prepare-download.mjs']) {
        if(!(await stat(join(root,file))).isFile())throw Error('Missing '+file);
      }
      const {version}=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
      console.log('RendeLoom '+version+' | Node '+process.versions.node+' | '+process.platform+' | SQLite ready');
    } else if (action==='start' && !rest.length) {
      const port = v.port ?? process.env.PORT ?? '3000';
      if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port)>65535) throw Error('Choose a port from 1 to 65535.');
      await privatePath(db);
      process.env.HOST='127.0.0.1'; process.env.PORT=port;
      process.env.PUBLIC_ORIGIN='http://127.0.0.1:'+port; process.env.DATABASE_PATH=db;
      delete process.env.TRUSTED_PROXY_IP;
      process.chdir(root);
      await import(new URL('scripts/prepare-download.mjs',project));
      await import(new URL('server/start.mjs',project));
    } else if (action==='backup' && rest.length===1) {
      await privatePath(db); await existingFile(db); snapshot('create',await privatePath(rest[0]),db);
    } else if (action==='check' && rest.length===1) {
      const source=await privatePath(rest[0]); await existingFile(source); snapshot('verify',source);
    } else if (action==='restore-copy' && rest.length===2) {
      const source=await privatePath(rest[0]),dir=await privatePath(rest[1]);
      await existingFile(source); snapshot('verify',source);
      await mkdir(dir,{mode:0o700}); // Never reuse an existing directory.
      const copy=join(dir,'rendeloom.sqlite');
      try {snapshot('create',copy,source);} catch(e) {try{await rmdir(dir);}catch{} throw e;}
      console.log('Restored an independent copy: '+copy);
      console.log('Start it with the start command, --database and an unused --port.');
    } else {throw Error(usage);}
  }
} catch(e) {
  console.error(e.code==='EEXIST'?'Destination exists. Use a new name.':e.code==='ENOENT'?'File or parent directory not found. Check the path.':e.message);
  process.exitCode=1;
}
