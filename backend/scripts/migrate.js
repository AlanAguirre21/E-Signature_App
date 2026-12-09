// Idempotent migrations (spec §28.5 step 3): sync indexes and ensure the settings document.
import mongoose from 'mongoose';
import { connectDb, disconnectDb } from '../src/db/connect.js';
import { getSettings } from '../src/db/models.js';
import { ensureSystemAdmin } from '../src/modules/auth/systemAdmin.js';

await connectDb();
for (const name of mongoose.modelNames()) {
  const model = mongoose.model(name);
  await model.createCollection().catch(() => {});
  const dropped = await model.syncIndexes();
  console.log(`indexes ok: ${model.collection.collectionName}${dropped.length ? ` (dropped ${dropped.join(', ')})` : ''}`);
}
await getSettings();
console.log('settings ok');
const sysAdmin = await ensureSystemAdmin();
console.log(`system admin ok: ${sysAdmin.z} (${sysAdmin.fullName})`);
await disconnectDb();
