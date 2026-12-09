/**
 * Atlas inventory — counts only. Prints collection counts and, per problem,
 * slug + sample-test count + whether a hidden-tests S3 key exists (no user
 * emails, passwords, URIs, or secrets are ever printed).
 * Usage: node scripts/atlas-inventory.js
 */
const path = require('path');

require('../backend/node_modules/dotenv').config({
  path: path.join(__dirname, '..', 'backend', '.env'),
});
const mongoose = require('../backend/node_modules/mongoose');

// Some local routers refuse SRV lookups (ECONNREFUSED _mongodb._tcp…); public DNS fixes it.
require('dns').setServers(['1.1.1.1', '8.8.8.8']);

(async () => {
  try {
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
    console.log('CONNECTED');
    const db = mongoose.connection.db;
    for (const c of ['users', 'problems', 'submissions', 'contests', 'hints']) {
      try {
        console.log(c, await db.collection(c).countDocuments());
      } catch (e) {
        console.log(c, 'ERR', e.message);
      }
    }
    const probs = await db
      .collection('problems')
      .find({}, { projection: { slug: 1, title: 1, sampleTestCases: 1, hiddenTestCasesS3Key: 1 } })
      .toArray();
    for (const p of probs) {
      console.log(
        'PROBLEM',
        p.slug || p.title || String(p._id),
        'samples=' + ((p.sampleTestCases && p.sampleTestCases.length) || 0),
        'hiddenKey=' + (p.hiddenTestCasesS3Key ? 'yes' : 'no'),
      );
    }
  } catch (e) {
    console.log('CONNECT_FAIL', e.message);
  } finally {
    await mongoose.disconnect().catch(() => {});
  }
})();
