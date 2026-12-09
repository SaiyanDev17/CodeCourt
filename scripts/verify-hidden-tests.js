/**
 * Independent verification of regenerated hidden tests:
 *   1. Parses each ZIP with the SAME pairing logic as
 *      backend/src/jobs/submission.worker.js downloadTestCases().
 *   2. Runs a straightforward Python "user solution" per problem against
 *      every generated input (exactly what the judge container executes).
 *   3. Compares with the SAME rules as isOutputCorrect(): trimmed exact
 *      match, plus the special two-sum pair validator.
 * Solutions are written to a temp dir by this script; nothing is committed
 * from the verification except this script itself.
 * Usage: node scripts/verify-hidden-tests.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const AdmZip = require('../backend/node_modules/adm-zip');

const ROOT = path.join(__dirname, '..');
const MANIFEST = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'rescued', 'test-cases', 'MANIFEST.json'), 'utf8'),
);

const SOLUTIONS = {
  'two-sum': `
import sys
data = list(map(int, sys.stdin.read().strip().split()))
n, arr, target = data[0], data[1:1 + data[0]], data[1 + data[0]]
seen = {}
for j, x in enumerate(arr):
    if target - x in seen:
        print(seen[target - x], j); break
    seen[x] = j
`,
  'reverse-array': `
import sys
data = list(map(int, sys.stdin.read().strip().split()))
print(' '.join(map(str, reversed(data[1:1 + data[0]]))))
`,
  'sum-of-array': `
import sys
data = list(map(int, sys.stdin.read().strip().split()))
print(sum(data[1:1 + data[0]]))
`,
  'count-even-numbers': `
import sys
data = list(map(int, sys.stdin.read().strip().split()))
print(sum(1 for x in data[1:1 + data[0]] if x % 2 == 0))
`,
};

// Verbatim pairing logic from submission.worker.js downloadTestCases()
function parseZipLikeWorker(zipPath) {
  const zip = new AdmZip(zipPath);
  const fileMap = {};
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    const entryPath = entry.entryName;
    const fileName = entryPath.split('/').pop();
    const match = fileName.match(/^(.*)\.(in|out|txt|ans)$/i);
    if (!match) continue;
    const baseName = match[1];
    const ext = match[2].toLowerCase();
    if (!fileMap[baseName]) fileMap[baseName] = {};
    const content = entry.getData().toString('utf8');
    const pathLower = entryPath.toLowerCase();
    if (pathLower.includes('/input/') || pathLower.startsWith('input/')) {
      fileMap[baseName].input = content;
    } else if (pathLower.includes('/output/') || pathLower.startsWith('output/')) {
      fileMap[baseName].output = content;
    } else if (ext === 'in') {
      fileMap[baseName].input = content;
    } else if (ext === 'out' || ext === 'ans') {
      fileMap[baseName].output = content;
    } else if (ext === 'txt' && !fileMap[baseName].input) {
      fileMap[baseName].input = content;
    } else {
      fileMap[baseName].output = content;
    }
  }
  return Object.values(fileMap).filter((p) => p.input !== undefined && p.output !== undefined);
}

// Verbatim logic from submission.worker.js isTwoSumOutputCorrect()
function isTwoSumOutputCorrect(input, actualOutput) {
  const tokens = input.trim().split(/\s+/).map(Number);
  const n = tokens[0];
  const nums = tokens.slice(1, 1 + n);
  const target = tokens[1 + n];
  const matches = actualOutput.match(/-?\d+/g);
  if (!matches || matches.length !== 2) return false;
  const i = Number(matches[0]);
  const j = Number(matches[1]);
  if (!Number.isInteger(i) || !Number.isInteger(j)) return false;
  if (i < 0 || j < 0 || i >= n || j >= n || i === j) return false;
  return nums[i] + nums[j] === target;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codecourt-verify-'));
const python = spawnSync('python', ['--version']).status === 0 ? 'python' : 'python3';

let failures = 0;
for (const p of MANIFEST.problems) {
  const solPath = path.join(tmp, `${p.slug}.py`);
  fs.writeFileSync(solPath, SOLUTIONS[p.slug].replace(/^\n/, ''));
  const zipPath = path.join(ROOT, 'rescued', 'test-cases', p.problemId, 'hidden.zip');
  const cases = parseZipLikeWorker(zipPath);
  let passed = 0;
  cases.forEach((tc, idx) => {
    const run = spawnSync(python, [solPath], { input: tc.input, encoding: 'utf8', timeout: 10000 });
    const actual = (run.stdout || '').trim();
    const ok = p.slug === 'two-sum'
      ? isTwoSumOutputCorrect(tc.input, actual)
      : actual === tc.output.trim();
    if (ok) passed++;
    else {
      failures++;
      console.log(`FAIL ${p.slug} case ${idx + 1}: expected=${JSON.stringify(tc.output.trim().slice(0, 60))} got=${JSON.stringify(actual.slice(0, 60))} stderr=${(run.stderr || '').trim().slice(0, 120)}`);
    }
  });
  console.log(`${p.slug}: ${passed}/${cases.length} cases passed with a user-style Python solution`);
}

if (failures > 0) { console.log(`VERIFY_FAIL ${failures} failure(s)`); process.exit(1); }
console.log('VERIFY_OK all generated hidden tests are solvable and judge-consistent');
