// Development seed: sample areas, positions, users, roles and document types.
// Usage: npm run seed            (users must set their PIN on first login)
//        npm run seed -- --with-pins   (DEV ONLY: every seeded user gets PIN 246810)
import { connectDb, disconnectDb } from '../src/db/connect.js';
import { Area, Position, User, SignatureRole, DocumentType, getSettings } from '../src/db/models.js';
import { hashPin } from '../src/modules/auth/pin.js';
import { config } from '../src/config/index.js';

if (config.isProd) {
  console.error('Refusing to seed sample data with NODE_ENV=production.');
  process.exit(1);
}
const withPins = process.argv.includes('--with-pins');
await connectDb();

const upsert = (Model, key, doc) => Model.findOneAndUpdate({ [key]: doc[key] }, { $set: doc }, { upsert: true, returnDocument: 'after', runValidators: true });

const areas = {};
for (const a of [
  { code: 'CAL', name: 'Calidad' },
  { code: 'PROD', name: 'Producción' },
  { code: 'SF', name: 'Smart Factory' },
  { code: 'DIR', name: 'Dirección' },
]) areas[a.code] = await upsert(Area, 'code', a);

const positions = {};
for (const p of [
  { code: 'ING_SF', title: 'Ingeniero Smart Factory', areaId: areas.SF._id },
  { code: 'SUP_PROD', title: 'Supervisor de Producción', areaId: areas.PROD._id },
  { code: 'GTE_CAL', title: 'Gerente de Calidad', areaId: areas.CAL._id },
  { code: 'DIR_PLANTA', title: 'Director de Planta', areaId: areas.DIR._id },
  { code: 'ING_CAL', title: 'Ingeniero de Calidad', areaId: areas.CAL._id },
]) positions[p.code] = await upsert(Position, 'code', p);

const pinHash = withPins ? await hashPin('246810') : null;
const users = {};
for (const u of [
  { z: 'Z100100', fullName: 'Administrador Smart Factory', email: 'admin.sf@zf.example', pos: 'ING_SF', area: 'SF', globalRole: 'admin' },
  { z: 'Z100101', fullName: 'Segundo Administrador', email: 'admin2.sf@zf.example', pos: 'ING_SF', area: 'SF', globalRole: 'admin' },
  { z: 'Z100500', fullName: 'María Hernández Soto', email: 'maria.hernandez@zf.example', pos: 'DIR_PLANTA', area: 'DIR' },
  { z: 'Z100345', fullName: 'Luis Martínez', email: 'luis.martinez@zf.example', pos: 'GTE_CAL', area: 'CAL', manager: 'Z100500' },
  { z: 'Z100200', fullName: 'Ana López Ruiz', email: 'ana.lopez@zf.example', pos: 'SUP_PROD', area: 'PROD', manager: 'Z100500' },
  { z: 'Z100777', fullName: 'Jorge Ramírez Peña', email: 'jorge.ramirez@zf.example', pos: 'ING_CAL', area: 'CAL', manager: 'Z100345' },
]) {
  const doc = {
    z: u.z,
    fullName: u.fullName,
    email: u.email,
    teamsUpn: u.email,
    positionId: positions[u.pos]._id,
    areaId: areas[u.area]._id,
    globalRole: u.globalRole || 'user',
    active: true,
  };
  if (withPins) Object.assign(doc, { pinHash, mustSetPin: false, pinChangedAt: new Date(), pinFailedCount: 0, pinLockedUntil: null, pinAdminLocked: false });
  users[u.z] = await upsert(User, 'z', doc);
  if (!withPins && !users[u.z].pinHash) await User.updateOne({ _id: users[u.z]._id }, { $set: { mustSetPin: true } });
}
for (const [z, m] of [
  ['Z100345', 'Z100500'],
  ['Z100200', 'Z100500'],
  ['Z100777', 'Z100345'],
]) await User.updateOne({ z }, { $set: { managerUserId: users[m]._id } });

for (const r of [
  { key: 'supervisor', label: 'Supervisor de Producción', holder: 'Z100200' },
  { key: 'gerente_calidad', label: 'Gerente de Calidad', holder: 'Z100345' },
  { key: 'director_planta', label: 'Director de Planta', holder: 'Z100500' },
  { key: 'ingeniero_calidad', label: 'Ingeniero de Calidad', holder: 'Z100777' },
]) await upsert(SignatureRole, 'key', { key: r.key, label: r.label, holderUserId: users[r.holder]._id, active: true });

for (const t of [
  { code: 'CAMBIO_PUESTO', name: 'Cambio de puesto' },
  { code: 'AUDITORIA_PROCESO', name: 'Auditoría de proceso' },
  { code: 'GENERAL', name: 'Aprobación general' },
]) await upsert(DocumentType, 'code', { ...t, active: true });

await getSettings();
console.log(`Seed complete. Users: ${Object.keys(users).join(', ')}${withPins ? ' — DEV PIN 246810' : ' — first login: "Primer ingreso"'}`);
await disconnectDb();
