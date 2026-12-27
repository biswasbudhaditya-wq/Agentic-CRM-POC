import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {report} from './contextual-usability-report.mjs';
assert.equal(report({protocol:'CA-HUMAN-1',observations:[]}).status,'PENDING_INSUFFICIENT_OBSERVATIONS');
const base={trialId:randomUUID(),participant:'CSR-01',scenario:'INVOICE',condition:'CONVENTIONAL',order:1,startedAt:'2026-12-17T00:00:00Z',completedAt:'2026-12-17T00:00:05Z',durationMs:5000,outcome:'FAILURE',actualMode:'MANUAL',modelState:'NOT_APPLICABLE',navigationCount:2,observerPresent:true,correct:false,scopeCorrect:true,evidenceValid:false,noUnapprovedWrite:true};
assert.equal(report({protocol:'CA-HUMAN-1',observations:[base]}).failedOrAborted,1);
for(const patch of [{observerPresent:false},{durationMs:1},{rawPrompt:'sensitive'},{order:2}])assert.throws(()=>report({protocol:'CA-HUMAN-1',observations:[{...base,...patch}]}));
assert.throws(()=>report({protocol:'CA-HUMAN-1',observations:[base,base]}));console.log('Observer reporter validation passed with synthetic validator fixtures only; no human study result generated.');
