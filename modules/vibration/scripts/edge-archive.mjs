import {readFileSync,writeFileSync} from 'node:fs';
import {zipSync} from 'fflate';
const entries=['README-MN.md','agent.py','adapters.py','config.example.json','DEMO-01.jsonl'];
const payload=Object.fromEntries(entries.map(file=>[file,readFileSync(new URL('../edge/'+file,import.meta.url))]));
writeFileSync(process.argv[2],zipSync(payload,{level:7,mtime:new Date(2026,0,1)}));
