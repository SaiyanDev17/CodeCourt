/**
 * Fetch full problem docs from Atlas -> rescued/problems.json (git-ignored).
 * Prints only slugs + field names (no statements in console spam).
 * Usage: node scripts/fetch-problems.js
 */
const fs = require('fs');
const path = require('path');

require('../backend/node_modules/dotenv').config({
  path: path.join(__dirname, '..', 'backend', '.env'),
});
const mongoose = require('../backend/node_modules/mongoose');
require('dns').setServers(['1.1.1.1', '8.8.8.8']); // local router refuses SRV lookups

(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  const problems = await mongoose.connection.db
    .collection('problems')
    .find({})
    .toArray();
  const out = path.join(__dirname, '..', 'rescued', 'problems.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(problems, null, 2));
  for (const p of problems) {
    console.log(
      'PROBLEM',
      p.slug || p.title,
      '| id=' + String(p._id),
      '| keys=' + Object.keys(p).join(','),
      '| samples=' + ((p.sampleTestCases || []).length),
    );
  }
  console.log('WROTE', out);
  await mongoose.disconnect();
})().catch(async (e) => {
  console.log('FETCH_FAIL', e.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
