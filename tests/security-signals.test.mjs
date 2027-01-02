import test from "node:test";
import assert from "node:assert/strict";
import { readSecuritySignals, securityNotices } from "../src/security/securitySignals.js";
const base={checked_at:"2027-01-01T13:00:00Z",role_changes:0,fee_changes:0,product_deletions:0,quota_limited_accounts:0};
test("valid zero signals are not alerts",()=>assert.deepEqual(securityNotices(readSecuritySignals(base)),[]));
test("only five recognized properties can leave parser",()=>{
  assert.deepEqual(readSecuritySignals({...base,customer_phone:"synthetic"}),base);
});
test("malformed or incomplete data is never displayed as healthy",()=>{
  for(const input of [null,{},[],{...base,checked_at:"invalid"},{...base,fee_changes:-1},{...base,role_changes:"0"},{...base,product_deletions:1.5},{...base,quota_limited_accounts:Infinity}]) assert.equal(readSecuritySignals(input),null);
});
test("threshold exactly five product deletions",()=>{
  assert.equal(securityNotices({...base,product_deletions:4}).length,0);
  assert.equal(securityNotices({...base,product_deletions:5}).length,1);
});
test("separate independent review indicators",()=>{
  assert.equal(securityNotices({...base,role_changes:1,fee_changes:1,product_deletions:5,quota_limited_accounts:1}).length,4);
});
