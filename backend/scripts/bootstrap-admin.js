// Create (or promote) an administrator — used once on a fresh production install.
// The user sets the PIN through "Primer ingreso" (Teams code), like any other user.
//
// Usage:
//   npm run bootstrap-admin -- --z Z123456 --name "Nombre Apellido" --email nombre.apellido@zf.com \
//        [--upn nombre.apellido@zf.com] [--area SF --area-name "Smart Factory"] [--position ING_SF --position-title "Ingeniero Smart Factory"]
import { connectDb, disconnectDb } from '../src/db/connect.js';
import { Area, Position, User, Z_REGEX, getSettings } from '../src/db/models.js';
import { audit, actors } from '../src/audit/audit.js';

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(' ')
    .split(/\s--/)
    .map((a) => a.replace(/^--/, '').trim())
    .filter(Boolean)
    .map((a) => {
      const i = a.indexOf(' ');
      return i < 0 ? [a, 'true'] : [a.slice(0, i), a.slice(i + 1).replace(/^"|"$/g, '')];
    }),
);

const z = String(args.z || '').toUpperCase();
if (!Z_REGEX.test(z) || !args.name || !args.email) {
  console.error('Usage: npm run bootstrap-admin -- --z Z123456 --name "Nombre Apellido" --email correo@zf.com [--upn …] [--area CODE --area-name …] [--position CODE --position-title …]');
  process.exit(2);
}

await connectDb();
const areaCode = (args.area || 'SF').toUpperCase();
const positionCode = (args.position || 'ING_SF').toUpperCase();
const area =
  (await Area.findOne({ code: areaCode })) || (await Area.create({ code: areaCode, name: args['area-name'] || 'Smart Factory' }));
const position =
  (await Position.findOne({ code: positionCode })) ||
  (await Position.create({ code: positionCode, title: args['position-title'] || 'Ingeniero Smart Factory', areaId: area._id }));

let user = await User.findOne({ z });
if (user?.systemAccount) {
  console.error(`${z} is the protected system account; it is managed from .env (SYSTEM_ADMIN_*).`);
  await disconnectDb();
  process.exit(2);
}
if (user) {
  user.globalRole = 'admin';
  user.active = true;
  await user.save();
  console.log(`${z} promoted to admin.`);
} else {
  user = await User.create({
    z,
    fullName: args.name,
    email: args.email.toLowerCase(),
    teamsUpn: (args.upn || args.email).toLowerCase(),
    positionId: position._id,
    areaId: area._id,
    globalRole: 'admin',
    mustSetPin: true,
  });
  console.log(`Admin ${z} created. Next: open the portal → "Primer ingreso" to set the PIN with a Teams code.`);
}
await getSettings();
await audit({ actor: actors.system(), action: 'user.bootstrap_admin', target: { type: 'user', id: user._id }, details: { z } });
await disconnectDb();
