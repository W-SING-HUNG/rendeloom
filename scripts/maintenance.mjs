/**
 * Explicit self-host SQLite maintenance. No customer account, activity,
 * appointment, ballot, or personal calendar data is removed.
 */
import {DatabaseSync} from 'node:sqlite';
import {lstat} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {verifyDatabaseSchema} from '../server/schema.mjs';
import {privateDataPath} from '../server/private-path.mjs';
const flags=process.argv.slice(2);
const mode=flags[0],path=process.env.DATABASE_PATH;
let db;
const maxPerTable=10000;
try{
 if(flags.length!==1||!['--dry-run','--apply'].includes(mode)||!path||!isAbsolute(path)||path===':memory:')throw Error('Usage: DATABASE_PATH=/absolute/existing.sqlite node scripts/maintenance.mjs --dry-run | --apply');
 const databasePath=await privateDataPath(path,{journals:true,singleLink:true});
 const info=await lstat(path);
 if(!info.isFile()||info.isSymbolicLink())throw Error('Use an existing regular SQLite database file.');
 db=new DatabaseSync(databasePath,{readOnly:mode==='--dry-run'});
 db.exec('PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON;');
 if(mode==='--apply')db.exec('BEGIN IMMEDIATE');
 else db.exec('BEGIN');
 let result,guard;
 try{
   guard=verifyDatabaseSchema(db);
   const now=Math.floor(Date.now()/1000);
   const plans=[
    {table:'auth_sessions',condition:'expires_at<=? OR NOT EXISTS(SELECT 1 FROM users u WHERE u.id=auth_sessions.user_id AND u.auth_version=auth_sessions.version)',args:[now],key:'token_hash'},
    {table:'auth_limits',condition:'expires_at<=?',args:[now],key:'bucket'},
    ...(guard.migrations>=3?[{table:'workspace_invites',condition:'expires_at<=? OR claim_nonce IS NOT NULL',args:[now],key:'id'}]:[]),
    ...(guard.migrations>=9?[{table:'inbox_items',condition:'created_at<?',args:[now-90*86400],key:'id'}]:[]),
    ...(guard.migrations>=12?['poll_response_transfers','series_response_transfers'].map(table=>({table,condition:'expires_at<=?',args:[now],key:'ballot_id'})):[])
   ];
   const matched=plan=>Number(db.prepare('SELECT count(*) AS n FROM '+plan.table+' WHERE '+plan.condition).get(...plan.args).n);
   result=plans.map(p=>{
     const eligible=matched(p);
     const removed=mode==='--apply'?Number(db.prepare('DELETE FROM '+p.table+' WHERE '+p.key+' IN (SELECT '+p.key+' FROM '+p.table+' WHERE '+p.condition+' LIMIT ?)').run(...p.args,maxPerTable).changes):0;
     return {table:p.table,eligible,removed,remaining:eligible-removed};
   });
   db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e;}
 console.log(JSON.stringify({mode,schema:guard.schema,limitPerTable:maxPerTable,records:result}));
}catch(e){
 console.error(e.code?'Maintenance could not be completed ('+e.code+').':e.message);
 process.exitCode=1;
}finally{db?.close();}
