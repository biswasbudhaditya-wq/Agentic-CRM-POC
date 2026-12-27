import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
const modes=['--poc3-subscription-journey','--poc3-customer-workspace','--poc3-m8-browser','--poc3-m7-wizard','--poc3-contextual-commercial','--poc3-m12-invoices','--poc3-m11-diagnostic'];
const attemptId=randomUUID(), suites=[], sources={};
for(const file of ['chatbot-ui/src/NewSubscriptionJourney.tsx','chatbot-ui/src/TraditionalCrmLive.tsx','chatbot-ui/src/OrderWorkspace.tsx','chatbot-ui/src/SubscriptionBrowser.tsx','chatbot-ui/src/ContextualAssistant.tsx','chatbot-ui/src/AdvisorWizard.tsx','chatbot-ui/src/CommercialWorkspace.tsx','chatbot-ui/src/commercialApi.ts','chatbot-ui/src/orderApi.ts','chatbot-ui/src/customerRoutes.ts','chatbot-ui/src/customerWorkspace.css','integration-tests/subscription-journey-browser.mjs','integration-tests/poc3-m8-order-browser.mjs','integration-tests/poc3-m7-wizard-browser.mjs','integration-tests/poc3-m11-browser.mjs','integration-tests/run-m4.mjs','crm-backend/target/crm-backend-0.1.0-SNAPSHOT.jar'])
  sources[file]=createHash('sha256').update(await readFile(new URL('../'+file,import.meta.url))).digest('hex');
for(const mode of modes) {
  const row={attemptId,mode,status:'STARTED',startedAt:new Date().toISOString()};
  await appendFile(new URL('./evidence/subscription-journey-regressions.jsonl',import.meta.url),JSON.stringify(row)+'\n');
  const started=performance.now();const child=spawn(process.execPath,['integration-tests/run-m4.mjs',mode],{env:process.env,stdio:'inherit'});
  const [exitCode]=await once(child,'exit');Object.assign(row,{status:exitCode===0?'PASS':'FAIL',exitCode,automatedSuiteMs:Math.round(performance.now()-started),completedAt:new Date().toISOString()});
  suites.push(row);await appendFile(new URL('./evidence/subscription-journey-regressions.jsonl',import.meta.url),JSON.stringify(row)+'\n');
  await writeFile(new URL('./evidence/subscription-journey-regressions-latest.json',import.meta.url),JSON.stringify({attemptId,status:suites.every(r=>r.status==='PASS')?'PASS':'FAIL',sources,suites,humanReview:'PENDING',humanHandlingTime:'NOT_MEASURED'},null,2)+'\n');
}
if(suites.some(r=>r.status!=='PASS'))process.exitCode=1;
