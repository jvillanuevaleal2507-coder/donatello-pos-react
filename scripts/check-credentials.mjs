import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function prohibitedPath(path) {
  const base=path.split("/").pop().toLowerCase();
  if (base===".env" || (base.startsWith(".env.") && ![".env.example",".env.template",".env.sample"].includes(base))) return true;
  return /(?:^|\/)backups?(?:\/|$)/i.test(path) || /\.(?:pem|key|p12|pfx|dump|backup|age|sql\.gz)$/i.test(base);
}

export function scanCredentialText(content) {
  const matches=[];
  const signatures=[
    ["private key",/-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/g],
    ["provider token",/\b(?:sk-(?:proj-|svcacct-|live-|test-)?[A-Za-z0-9_-]{25,}|sb_secret_[A-Za-z0-9_-]{20,}|sbp_[a-f0-9]{32,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{35,}|xox[baprs]-[A-Za-z0-9-]{20,}|EAA[A-Za-z0-9]{40,}|AKIA[A-Z0-9]{16})\b/g],
    ["database credentials",/\bpostgres(?:ql)?:\/\/[^@\s'"\x60]+:[^@\s'"\x60]+@[^/\s'"\x60]+/gi],
    ["JWT",/\beyJ[A-Za-z0-9_-]{6,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g]
  ];
  for (const [kind,re] of signatures) for (const match of content.matchAll(re)) {
    if (kind==="database credentials" && /@(?:localhost|127\.0\.0\.1)(?::|$)|example\.com|synthetic-only/i.test(match[0])) continue;
    if (kind==="JWT") {
      try { if (JSON.parse(Buffer.from(match[0].split(".")[1],"base64url").toString("utf8")).role==="anon") continue; } catch {}
    }
    matches.push({kind,line:content.slice(0,match.index).split("\n").length});
  }
  return matches;
}

export function scanTracked() {
  const paths=execFileSync("git",["ls-files","-z"],{encoding:"utf8"}).split("\0").filter(Boolean);
  const findings=[];
  let checked=0;
  for (const path of paths) {
    if (prohibitedPath(path)) {findings.push({path,kind:"prohibited credential/backup file"});continue;}
    if (!/(?:^|\/)\.[^/]+$|\.(?:js|jsx|ts|tsx|mjs|cjs|sql|json|ya?ml|md|toml|txt|html|py|sh|cmd|bat|ini|conf|ps1|csv)$/i.test(path)) continue;
    const size=statSync(path).size;
    if (size>5*1024*1024) {findings.push({path,kind:"large text file requires manual secret review"});continue;}
    const content=readFileSync(path,"utf8");
    checked++;
    for (const finding of scanCredentialText(content)) findings.push({path,...finding});
  }
  return {checked,findings};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {checked,findings}=scanTracked();
  // Never emit matched text, even in a public CI log.
  for (const finding of findings) console.error(`${finding.path}${finding.line?":"+finding.line:""}: ${finding.kind}`);
  console.log(`${checked} source files checked; ${findings.length} potential issues.`);
  if (findings.length) process.exitCode=1;
}
