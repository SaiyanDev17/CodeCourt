/**
 * Atlas dump without mongodump/Docker — writes standard mongodump-format
 * .bson files (one per collection, concatenated BSON documents) to
 * ./rescued/mongo/dump-<timestamp>/mongodb/<collection>.bson
 * Restore: mongorestore --uri "<new-uri>" --db <dbname> <dumpdir>/mongodb
 *          (mongorestore ships in mongodb-database-tools / the mongo Docker image)
 * Never prints the URI or document contents. Counts only.
 * Usage: node scripts/atlas-dump.js
 */
const fs = require('fs');
const path = require('path');

require('../backend/node_modules/dotenv').config({
  path: path.join(__dirname, '..', 'backend', '.env'),
});
const mongoose = require('../backend/node_modules/mongoose');
const { BSON } = require('../backend/node_modules/bson');

// Some local routers refuse SRV lookups (ECONNREFUSED _mongodb._tcp…); public DNS fixes it.
require('dns').setServers(['1.1.1.1', '8.8.8.8']);

(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  const db = mongoose.connection.db;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = path.join(__dirname, '..', 'rescued', 'mongo', `dump-${stamp}`, db.databaseName);
  fs.mkdirSync(outDir, { recursive: true });

  const collections = (await db.listCollections().toArray()).map((c) => c.name);
  for (const name of collections) {
    if (name.startsWith('system.')) continue;
    const docs = await db.collection(name).find({}).toArray();
    const buf = Buffer.concat(docs.map((d) => BSON.serialize(d)));
    fs.writeFileSync(path.join(outDir, `${name}.bson`), buf);
    console.log(name, docs.length, 'docs ->', path.relative(process.cwd(), path.join(outDir, `${name}.bson`)));
  }
  console.log('DUMP_OK', outDir);
  await mongoose.disconnect();
})().catch(async (e) => {
  console.log('DUMP_FAIL', e.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
