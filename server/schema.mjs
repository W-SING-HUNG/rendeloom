/** Schema verification for locally administered SQLite release files. */
import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';
const migrationDir=new URL('../drizzle/',import.meta.url);
export function migrationFiles(){
 return readdirSync(migrationDir).filter(n=>/^\d+_.+\.sql$/.test(n)).sort();
}
export function migrationSource(file){return readFileSync(new URL(file,migrationDir),'utf8');}
export function recordedMigrations(db,known=migrationFiles()){
 const exists=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='rl_migrations'").get();
 if(!exists)throw Error('Missing RendeLoom migration ledger.');
 const ledger=db.prepare('PRAGMA table_info(rl_migrations)').all();
 if(ledger.length!==2 || ledger[0].name!=='name'||ledger[0].type!=='TEXT'||ledger[0].pk!==1||
   ledger[1].name!=='applied_at'||ledger[1].type!=='TEXT'||ledger[1].notnull!==1)
   throw Error('The migration ledger schema is unrecognized.');
 const applied=db.prepare('SELECT name FROM rl_migrations ORDER BY name').all().map(r=>r.name);
 if(applied.length>known.length||applied.some((name,i)=>name!==known[i]))throw Error('The database migration ledger is newer, incomplete or unrecognized. Use its matching release.');
 return applied;
}
const quote=s=>'"'+s.replaceAll('"','""')+'"';
const sqlObjects=db=>db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name<>'rl_migrations' ORDER BY type,name").all();
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const compact=s=>s?.replace(/\s+/g,' ').trim()??null;
function structure(db,obj){
 if(obj.type==='table')return {
   columns:db.prepare('PRAGMA table_xinfo('+quote(obj.name)+')').all(),
   foreignKeys:db.prepare('PRAGMA foreign_key_list('+quote(obj.name)+')').all(),
   constraints:compact(obj.sql)
 };
 if(obj.type==='index')return {columns:db.prepare('PRAGMA index_xinfo('+quote(obj.name)+')').all(),sql:compact(obj.sql)};
 return {sql:compact(obj.sql)};
}
/** Verify every expected object of the recorded release, not merely integrity or table count. */
export function verifyDatabaseSchema(db,{minimum=2}={}){
 const known=migrationFiles(),applied=recordedMigrations(db,known);
 if(applied.length<minimum)throw Error('Not a complete RendeLoom database.');
 const expected=new DatabaseSync(':memory:');
 try{
   expected.exec('PRAGMA foreign_keys=ON;');
   for(const file of applied)expected.exec(migrationSource(file));
   const actual=new Map(sqlObjects(db).map(x=>[x.type+':'+x.name,x])),wantedObjects=sqlObjects(expected);
   for(const wanted of wantedObjects){
      const got=actual.get(wanted.type+':'+wanted.name);
      if(!got||got.tbl_name!==wanted.tbl_name||!equal(structure(db,got),structure(expected,wanted)))
        throw Error('Database schema does not match its recorded release: '+wanted.name+'.');
   }
   if(actual.size!==wantedObjects.length)throw Error('The database contains schema objects not recorded by this release.');
   return {migrations:applied.length,schema:'ok',latest:applied.at(-1)??null};
 }finally{expected.close();}
}
