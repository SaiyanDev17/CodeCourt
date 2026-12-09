/**
 * Regenerate hidden test cases for every published problem.
 *
 * Why: the original hidden-test ZIPs lived only in the old AWS account's S3
 * bucket, and access to that account was lost (IAM user deleted by the owner).
 * The problems themselves (statements + samples) survive in MongoDB Atlas.
 *
 * Method:
 *   1. Load problems (rescued/problems.json snapshot, else live Atlas).
 *   2. Reference solvers below MUST reproduce every sample output exactly
 *      (after trim — the judge compares trimmed strings: submission.worker.js
 *      isOutputCorrect). Generation aborts if any sample fails validation.
 *   3. Deterministic (seeded) edge-case + randomized generation per problem.
 *   4. Writes rescued/test-cases/<problemId>/hidden.zip in the
 *      input/N.txt + output/N.txt layout the worker parser expects, then
 *      re-reads each ZIP and re-verifies every case against the reference.
 *
 * Restore to a new bucket:
 *   aws s3 sync ./rescued/test-cases/ s3://<new-bucket>/test-cases/
 * (keys land at test-cases/{problemId}/hidden.zip, matching hiddenTestCasesS3Key)
 *
 * Usage: node scripts/generate-hidden-tests.js
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const AdmZip = require('../backend/node_modules/adm-zip');
const ROOT = path.join(__dirname, '..');

// ---------------------------------------------------------------- RNG utils
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
const randInt = (rng, min, max) => min + Math.floor(rng() * (max - min + 1));
function shuffled(rng, arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const randomArray = (rng, n, min, max) => Array.from({ length: n }, () => randInt(rng, min, max));

// ------------------------------------------------------------ reference solvers
// Input format (all problems): first token n, then n integers, then (two-sum) target.
function parseArrayInput(input) {
  const tokens = input.trim().split(/\s+/).map(Number);
  const n = tokens[0];
  return { n, arr: tokens.slice(1, 1 + n), rest: tokens.slice(1 + n) };
}
const SOLVERS = {
  'two-sum': (input) => {
    const { arr, rest } = parseArrayInput(input);
    const target = rest[0];
    const seen = new Map();
    for (let j = 0; j < arr.length; j++) {
      const need = target - arr[j];
      if (seen.has(need)) return `${seen.get(need)} ${j}`;
      seen.set(arr[j], j);
    }
    throw new Error('two-sum: no pair found (reference solver)');
  },
  'reverse-array': (input) => parseArrayInput(input).arr.slice().reverse().join(' ') + '\n',
  'sum-of-array': (input) => parseArrayInput(input).arr.reduce((s, x) => s + BigInt(x), 0n).toString() + '\n',
  'count-even-numbers': (input) => parseArrayInput(input).arr.filter((x) => x % 2 === 0).length + '\n',
};

// ---------------------------------------------------------------- generators
const fmtArray = (arr) => `${arr.length}\n${arr.join(' ')}\n`;
const fmtTwoSum = (arr, target) => `${arr.length}\n${arr.join(' ')}\n${target}`;

function countTwoSumSolutions(nums, target) {
  const freq = new Map();
  let total = 0;
  for (const x of nums) { total += freq.get(target - x) || 0; freq.set(x, (freq.get(x) || 0) + 1); }
  return total;
}
function twoSumCase(rng, n, i, j, lo, hi) {
  for (let attempt = 0; attempt < 500; attempt++) {
    const nums = randomArray(rng, n, lo, hi);
    const a = randInt(rng, lo, hi);
    const b = randInt(rng, lo, hi);
    nums[i] = a; nums[j] = b;
    const target = a + b;
    if (countTwoSumSolutions(nums, target) === 1) return fmtTwoSum(nums, target);
  }
  throw new Error(`two-sum generator could not build a unique-solution case (n=${n})`);
}
function genTwoSum(rng) {
  const cases = [
    fmtTwoSum([3, 3], 6),
    fmtTwoSum([-5, -7], -12),
    fmtTwoSum([0, 0], 0),
    fmtTwoSum([1000000000, 1000000000], 2000000000),
    fmtTwoSum([-1000000000, 1000000000], 0),
    fmtTwoSum([4, 4, 7, 3], 8),          // duplicate values, unique pair (0,1)
    fmtTwoSum([0, 5, -5, 2], 0),         // zero is not part of the unique pair
    twoSumCase(rng, 5, 0, 1, -20, 20),   // pair at start
    twoSumCase(rng, 5, 3, 4, -20, 20),   // pair at end
    twoSumCase(rng, 9, 4, 5, -50, 50),   // pair in middle
    twoSumCase(rng, 10, 2, 7, -100, -1), // all negative
    twoSumCase(rng, 15, 1, 13, -1000, 1000),
    twoSumCase(rng, 50, 10, 40, -1000000000, 1000000000),
    twoSumCase(rng, 100, 0, 99, -1000000000, 1000000000),
    twoSumCase(rng, 100, 49, 50, -100, 100),
    twoSumCase(rng, 500, 123, 456, -1000000000, 1000000000),
    twoSumCase(rng, 1000, 0, 999, -1000000000, 1000000000),
    twoSumCase(rng, 10000, 0, 9999, -1000000000, 1000000000),
    twoSumCase(rng, 10000, 5000, 5001, -1000000000, 1000000000),
  ];
  // sorted arrays with a planted pair
  for (const make of [
    () => { const a = randomArray(rng, 30, -500, 500).sort((x, y) => x - y); a[3] = -400; a[25] = 400; return fmtTwoSum(a, 0); },
    () => { const a = randomArray(rng, 30, -500, 500).sort((x, y) => y - x); a[2] = 250; a[27] = -250; return fmtTwoSum(a, 0); },
  ]) {
    const c = make();
    const { arr, rest } = parseArrayInput(c);
    if (countTwoSumSolutions(arr, rest[0]) === 1) cases.push(c);
  }
  return cases;
}

function genArrayProblem(rng, slug) {
  const arrays = [
    [42],
    [1, 2],
    [7, 7, 7, 7],
    [0, 0, 0],
    [-1, -2, -3],
    [1000000000, -1000000000, 999999999, -999999999],
    [5, 4, 3, 2, 1],
    [1, 2, 3, 4, 5],
    randomArray(rng, 10, -100, 100),
    randomArray(rng, 20, -100, 100),
    randomArray(rng, 100, -1000000, 1000000),
    randomArray(rng, 100, -10, 10),
    randomArray(rng, 1000, -1000000000, 1000000000),
    randomArray(rng, 10000, -1000000000, 1000000000),
    randomArray(rng, 10000, -100, 100),
    shuffled(rng, randomArray(rng, 50, -1000, 1000)),
  ];
  if (slug === 'reverse-array') {
    arrays.push([1, 2, 3, 2, 1]); // palindrome
    arrays.push(Array.from({ length: 9999 }, (_, i) => i)); // large ascending
  }
  if (slug === 'sum-of-array') {
    arrays.push(Array(10000).fill(1000000000)); // 1e13 — needs 64-bit
    arrays.push(Array.from({ length: 1000 }, (_, i) => (i % 2 === 0 ? 1000000000 : -1000000000))); // cancels to 0
    arrays.push(Array(100).fill(-1000000000));
  }
  if (slug === 'count-even-numbers') {
    arrays.push([0, 1, 0, -2, -3, 4, -4, 7]); // zero counts as even; negative evens count
    arrays.push(Array(100).fill(3));          // all odd -> 0
    arrays.push(Array(100).fill(-8));         // all even -> 100
    arrays.push([1000000000, 999999999, -1000000000, -999999999, 0]);
  }
  return arrays.map(fmtArray);
}

// ------------------------------------------------------------------- loading
async function loadProblems() {
  const snapshot = path.join(ROOT, 'rescued', 'problems.json');
  if (fs.existsSync(snapshot)) return JSON.parse(fs.readFileSync(snapshot, 'utf8'));

  require('../backend/node_modules/dotenv').config({ path: path.join(ROOT, 'backend', '.env') });
  const mongoose = require('../backend/node_modules/mongoose');
  require('dns').setServers(['1.1.1.1', '8.8.8.8']);
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  const problems = await mongoose.connection.db.collection('problems').find({}).toArray();
  await mongoose.disconnect();
  return problems;
}

// ---------------------------------------------------------------------- main
(async () => {
  const problems = await loadProblems();
  const manifest = { generatedAt: new Date().toISOString(), problems: [] };

  for (const problem of problems) {
    const slug = problem.slug;
    const solve = SOLVERS[slug];
    if (!solve) throw new Error(`No reference solver/generator for slug "${slug}" — add one to this script.`);

    // 1. Reference must reproduce every sample (trimmed comparison, like the judge).
    problem.sampleTestCases.forEach((tc, idx) => {
      const got = solve(tc.input).trim();
      const expected = tc.output.trim();
      if (got !== expected) {
        throw new Error(`[${slug}] sample ${idx + 1} validation FAILED: reference="${got}" expected="${expected}" input=${JSON.stringify(tc.input)}`);
      }
    });

    // 2. Generate (dedupe inputs, keep deterministic order).
    const rng = mulberry32(hashSeed(slug));
    const raw = slug === 'two-sum' ? genTwoSum(rng) : genArrayProblem(rng, slug);
    const inputs = [...new Set(raw)];
    const cases = inputs.map((input) => ({ input, output: solve(input) }));

    // 3. Sanity: two-sum cases must have exactly one solution.
    if (slug === 'two-sum') {
      for (const c of cases) {
        const { arr, rest } = parseArrayInput(c.input);
        if (countTwoSumSolutions(arr, rest[0]) !== 1) throw new Error(`[${slug}] generated case lacks a unique solution`);
      }
    }

    // 4. Write ZIP in worker layout: input/N.txt + output/N.txt (1-indexed).
    const zip = new AdmZip();
    cases.forEach((c, i) => {
      zip.addFile(`input/${i + 1}.txt`, Buffer.from(c.input, 'utf8'));
      zip.addFile(`output/${i + 1}.txt`, Buffer.from(c.output, 'utf8'));
    });
    const zipBuffer = zip.toBuffer();
    const key = `test-cases/${problem._id}/hidden.zip`;
    const outPath = path.join(ROOT, 'rescued', 'test-cases', String(problem._id), 'hidden.zip');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, zipBuffer);

    // 5. Re-read the ZIP the way the worker does and re-verify every pair.
    const reread = new AdmZip(outPath);
    const byBase = {};
    for (const entry of reread.getEntries()) {
      if (entry.isDirectory) continue;
      const base = entry.entryName.split('/').pop().replace(/\.[^.]+$/, '');
      byBase[base] = byBase[base] || {};
      if (entry.entryName.startsWith('input/') || entry.entryName.includes('/input/')) byBase[base].input = entry.getData().toString('utf8');
      if (entry.entryName.startsWith('output/') || entry.entryName.includes('/output/')) byBase[base].output = entry.getData().toString('utf8');
    }
    const pairs = Object.values(byBase);
    if (pairs.length !== cases.length) throw new Error(`[${slug}] ZIP re-read count ${pairs.length} != ${cases.length}`);
    for (const pair of pairs) {
      if (solve(pair.input).trim() !== pair.output.trim()) throw new Error(`[${slug}] ZIP re-verification failed for a case`);
    }

    const sha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex');
    manifest.problems.push({
      slug, problemId: String(problem._id), s3Key: key,
      cases: cases.length, bytes: zipBuffer.length, sha256,
      sampleValidation: 'pass', zipRereadVerification: 'pass',
    });
    console.log(`OK ${slug}: ${cases.length} cases, samples validated, ZIP verified -> ${path.relative(ROOT, outPath)} (${zipBuffer.length} bytes, sha256 ${sha256.slice(0, 12)}…)`);
  }

  const manifestPath = path.join(ROOT, 'rescued', 'test-cases', 'MANIFEST.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  console.log('MANIFEST', path.relative(ROOT, manifestPath));
  console.log('Restore: aws s3 sync ./rescued/test-cases/ s3://<new-bucket>/test-cases/ --exclude MANIFEST.json');
})().catch((e) => {
  console.error('GENERATE_FAIL', e.stack || e.message);
  process.exit(1);
});
