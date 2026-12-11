# Deployment — E-Signature Portal (Ubuntu + PM2)

Runbook for installing and operating the portal on the plant server. Follows spec §24 (security), §28 (deployment) and §23 (storage and backups).

## 1. Before you start (from IT)

| Item | Spec ref | Needed for |
| --- | --- | --- |
| DNS name `esign.<plant domain>` and TLS certificate from the ZF IT CA | O6 | HTTPS |
| Seal certificate `.p12` "ZF El Salto — E-Signature Service" from ZF IT PKI | O5 | Sealing every PDF version |
| Teams Workflows webhook trigger + Flow bot allowed in the tenant; service account to own the flows | O2 | PIN codes and notifications |
| Off-server backup target (NAS mount or second disk) | O8 | Backups |
| SMTP relay (optional) | O13 | E-mail fallback for codes |
| Phones can reach the server (plant Wi-Fi / VPN) | O7 | QR verification and phone signing |

## 2. Server preparation

```bash
sudo apt update
sudo apt install -y libreoffice-writer-nogui fonts-crosextra-carlito fonts-crosextra-caladea \
  ttf-mscorefonts-installer fontconfig chrony ufw unattended-upgrades rsync
# Node.js 24 LTS (NodeSource or nvm) and MongoDB 8 from the official MongoDB repository
sudo npm install -g pm2
pm2 install pm2-logrotate
pm2 set pm2-logrotate:max_size 10M && pm2 set pm2-logrotate:retain 30

# Service user without login shell, directory layout (spec §23.1)
sudo useradd --system --create-home --home-dir /home/esign --shell /usr/sbin/nologin esign
sudo mkdir -p /srv/esign/{app,data,certs/tls,certs/seal,backups,logs}
sudo chown -R esign:esign /srv/esign && sudo chmod 750 /srv/esign/data

# Firewall: 3060 (portal) from plant networks, 22 from the IT admin range only (adjust ranges)
sudo ufw default deny incoming
sudo ufw allow from 10.0.0.0/8 to any port 3060 proto tcp
sudo ufw allow from <IT_ADMIN_RANGE> to any port 22 proto tcp
sudo ufw enable
timedatectl            # NTP must be active: signature timestamps depend on it
```

Install any licensed ZF corporate fonts into `/usr/local/share/fonts` and run `fc-cache -f` so DOCX conversion matches the original layout.

## 3. MongoDB (single-node replica set, auth on, localhost only)

`/etc/mongod.conf`:

```yaml
net:
  bindIp: 127.0.0.1
security:
  authorization: enabled
replication:
  replSetName: rs0
```

```bash
sudo systemctl restart mongod
mongosh --eval 'rs.initiate()'
mongosh admin --eval '
  db.createUser({ user: "root_admin", pwd: passwordPrompt(), roles: ["root"] });'
mongosh -u root_admin admin --eval '
  db.createUser({ user: "esign_app", pwd: passwordPrompt(), roles: [{ role: "readWrite", db: "esign" }] });
  db.createUser({ user: "esign_backup", pwd: passwordPrompt(), roles: ["backup"] });'
```

## 4. Application

```bash
sudo -u esign git clone <repo> /srv/esign/app
cd /srv/esign/app
sudo -u esign npm ci --prefix backend
sudo -u esign npm ci --prefix frontend && sudo -u esign npm run build --prefix frontend

# Certificates
sudo cp server.crt server.key /srv/esign/certs/tls/ && sudo cp seal.p12 /srv/esign/certs/seal/
sudo chown -R esign:esign /srv/esign/certs && sudo chmod 400 /srv/esign/certs/tls/server.key /srv/esign/certs/seal/seal.p12

# Environment
sudo -u esign cp backend/.env.example backend/.env
sudo -u esign nano backend/.env       # fill every value; see the comments in the file
sudo chmod 400 backend/.env
```

Required values: `MONGO_URI` (with `esign_app` and `replicaSet=rs0`), `SESSION_SECRET`, `DATA_ENCRYPTION_KEY` (`openssl rand -base64 32`), `SEAL_P12_PATH` / `SEAL_P12_PASSPHRASE`, `TLS_CERT_PATH` / `TLS_KEY_PATH`, `PUBLIC_BASE_URL` (the URL printed in every QR code: get it right before the first signature), `PA_OTP_FLOW_URL`, `PA_NOTIFY_FLOW_URL`, `PA_FLOW_SECRET`, `SYSTEM_ADMIN_Z` / `SYSTEM_ADMIN_PIN` / `SYSTEM_ADMIN_EMAIL` (see below). `OTP_DEV_ECHO` is ignored when `NODE_ENV=production`.

The API listens on port **3060** (`PORT` in `backend/.env`, also pinned in `ecosystem.config.cjs`). It is above 1024, so no `setcap` is needed. Because the port is not the HTTPS default, `PUBLIC_BASE_URL` must include it (e.g. `https://esign.elsalto.local:3060`); to serve on plain `https://esign.elsalto.local` instead, redirect 443 → 3060 in the firewall and leave the port out of `PUBLIC_BASE_URL`.

```bash
cd /srv/esign/app/backend
sudo -u esign npm run migrate          # also creates the protected "Administrador Control" account
cd /srv/esign/app
sudo -u esign pm2 start ecosystem.config.cjs
sudo -u esign pm2 save
sudo pm2 startup systemd -u esign --hp /home/esign
```

**Administrador Control (protected system account).** `npm run migrate` creates it from `SYSTEM_ADMIN_Z`, `SYSTEM_ADMIN_PIN`, `SYSTEM_ADMIN_NAME` and `SYSTEM_ADMIN_EMAIL` (optional `SYSTEM_ADMIN_TEAMS_UPN`); if a user with that Z already exists, it is converted into this account. The API re-applies these values on every start. No one can edit, deactivate, demote, reset or change the PIN of this account from the portal or the user import, admins included. To change its PIN or e-mail, edit `backend/.env` and run `pm2 reload esign-api`. It logs in with Z + PIN + Teams code like everyone else, so `SYSTEM_ADMIN_EMAIL`/`SYSTEM_ADMIN_TEAMS_UPN` must be a real Teams account. After 5 wrong PINs it is locked for 15 minutes, but it is never locked permanently.

Further admins can be added from the portal, or with `npm run bootstrap-admin -- --z Z123456 --name "Nombre Apellido" --email nombre.apellido@zf.com`. A new admin opens the portal → **Primer ingreso**, receives a Teams code, sets a PIN and draws a signature. Then, in the admin console: Catálogos (areas, positions, document types) → Usuarios (import the HR CSV/XLSX) → Roles de firma → Apps e integración.

## 5. Power Automate flows (spec §22)

Create two flows owned by the service account, both with the trigger **When a Teams webhook request is received** (Teams Workflows).

**ESIGN-OTP** and **ESIGN-NOTIFY** — same structure:

1. Trigger: *When a Teams webhook request is received*. Copy the generated URL into `PA_OTP_FLOW_URL` / `PA_NOTIFY_FLOW_URL`.
2. *Parse JSON* on the body with this schema:
   ```json
   { "type": "object", "properties": {
       "secret": { "type": "string" }, "upn": { "type": "string" }, "kind": { "type": "string" },
       "text": { "type": "string" }, "link": { "type": ["string", "null"] }, "code": { "type": "string" } } }
   ```
3. *Condition*: `secret` equals the value you put in `PA_FLOW_SECRET`. If not → *Terminate* (Failed).
4. *Post card in a chat or channel* → Post as **Flow bot** → Post in **Chat with Flow bot** → Recipient `upn`.
   Card text: `text` (already written in Spanish, with the code in bold for OTPs). For ESIGN-NOTIFY add an *Open URL* action with `link` when it is not null.

The backend posts `{ secret, upn, kind, text, link, …extra fields }`; codes are never logged by the server. If the OTP flow fails twice (10 s timeout each), the backend falls back to e-mail when `SMTP_URL` is set. Delivery failures appear on the admin dashboard.

Throughput: the reminder job sends at most 1 message per second.

## 6. Backups (spec §23.4)

```bash
sudo -u esign crontab -e
# 01:30 nightly: MongoDB + files to the off-server target, 30 daily + 12 monthly
30 1 * * * BACKUP_TARGET=/mnt/nas/esign MONGO_BACKUP_URI='mongodb://esign_backup:***@127.0.0.1:27017/?authSource=admin' DATA_DIR=/srv/esign/data /srv/esign/app/deploy/backup.sh >> /srv/esign/logs/backup.log 2>&1
```

Also archive `backend/.env` and `/srv/esign/certs` encrypted (`age` or `gpg`) whenever they change. **Quarterly restore test:** restore the latest mongo archive (`mongorestore --archive=… --gzip`) and file snapshot to a test VM, start the app, and run the integrity check from the admin dashboard (the nightly job at 02:30 also runs it). AC-15 passes when no integrity alerts appear.

## 7. Scheduled jobs (inside `esign-worker`)

| Job | Schedule (America/Mexico_City) |
| --- | --- |
| reminders | every 30 min |
| expire-slots | every 15 min |
| webhook-dispatch | every minute (and immediately after each event) |
| cleanup-tmp | hourly |
| integrity-check | 02:30 |
| purge-deleted | 03:00 |

## 8. Release procedure (spec §28.5)

```bash
cd /srv/esign/app
sudo -u esign git fetch --tags && sudo -u esign git checkout <tag>
sudo -u esign npm ci --prefix backend && sudo -u esign npm ci --prefix frontend && sudo -u esign npm run build --prefix frontend
sudo -u esign npm run migrate --prefix backend
sudo -u esign pm2 reload esign-api && sudo -u esign pm2 restart esign-worker
```

Smoke test: `curl -s https://esign.<domain>/api/v1/health`, log in, open the verification page of a known signature.

## 9. Monitoring

- `/api/v1/health` (no auth) for uptime checks.
- Admin → Tablero: job queue, failed jobs, disk usage (alert at 80 %), last backup, last integrity check, seal certificate expiry, OTP delivery failures, open integrity alerts.
- Logs: `pm2 logs` (JSON, rotated by pm2-logrotate). PINs, codes, API keys, secrets and session ids are never logged.

## 10. Known limits of v1

- Rate limits are kept in memory per API process; with 2 PM2 instances the effective limits are about double.
- Tags are masked with white rectangles (spec §14.4); their text still exists under the mask, so PDF text search can find them.
- Teams codes are visible in the Flow bot chat history; they expire in 5 minutes and are single-use.
