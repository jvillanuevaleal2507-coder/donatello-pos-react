import test from "node:test";
import assert from "node:assert/strict";
import { prohibitedPath, scanCredentialText } from "../scripts/check-credentials.mjs";

test("blocks private material and backup files but allows documentation templates",()=>{
  for(const path of [".env","nested/.env.production","cert.key","data.dump","backups/roles.sql","nested/backup/file.sql.gz"]) assert.equal(prohibitedPath(path),true);
  for(const path of [".env.example","src/App.jsx","supabase/migrations/example.sql"]) assert.equal(prohibitedPath(path),false);
});
test("strong credential fingerprints are redacted",()=>{
  const token="sk-"+"a".repeat(40);
  const text="const secret = "+token;
  assert.deepEqual(scanCredentialText(text),[{kind:"provider token",line:1}]);
  assert.ok(!JSON.stringify(scanCredentialText(text)).includes(token));
  assert.equal(scanCredentialText("-----BEGIN "+"PRIVATE KEY-----").length,1);
  assert.equal(scanCredentialText("postgresql://account:"+"secret"+"@db.host.example/database").length,1);
});
test("public anon JWT is allowed; privileged JWT is not",()=>{
  const jwt=role=>[Buffer.from(JSON.stringify({alg:"HS256"})).toString("base64url"),Buffer.from(JSON.stringify({role})).toString("base64url"),"a".repeat(40)].join(".");
  assert.equal(scanCredentialText(jwt("anon")).length,0);
  assert.equal(scanCredentialText(jwt("service_role")).length,1);
});
test("synthetic loopback connection is not production exposure",()=>{
  assert.equal(scanCredentialText("postgresql://synthetic:fixture@localhost:5432/postgres").length,0);
});
