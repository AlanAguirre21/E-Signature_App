// Data model, spec §8. All timestamps UTC.
import mongoose from 'mongoose';

const { Schema, model } = mongoose;
const ObjectId = Schema.Types.ObjectId;

/** Blocks updates/deletes through mongoose for insert-only collections (spec §8.8, §8.10, §8.12). */
function insertOnly(schema) {
  const block = function () {
    throw new Error(`${this.model?.modelName || 'collection'} is insert-only`);
  };
  for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'deleteOne', 'deleteMany', 'findOneAndDelete']) {
    schema.pre(op, block);
  }
}

export const Z_REGEX = /^Z[0-9A-Z]{3,12}$/;
export const ROLE_KEY_REGEX = /^[a-z0-9_]{2,40}$/;

// ---------------------------------------------------------------- reference data
const areaSchema = new Schema(
  {
    code: { type: String, required: true, unique: true, trim: true, uppercase: true },
    name: { type: String, required: true, trim: true },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);
export const Area = model('Area', areaSchema, 'areas');

const positionSchema = new Schema(
  {
    code: { type: String, required: true, unique: true, trim: true, uppercase: true },
    title: { type: String, required: true, trim: true },
    areaId: { type: ObjectId, ref: 'Area' },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);
export const Position = model('Position', positionSchema, 'positions');

// ---------------------------------------------------------------- users
const userSchema = new Schema(
  {
    z: { type: String, required: true, unique: true, uppercase: true, trim: true, match: Z_REGEX },
    fullName: { type: String, required: true, trim: true, minlength: 3, maxlength: 120 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    teamsUpn: { type: String, required: true, lowercase: true, trim: true },
    positionId: { type: ObjectId, ref: 'Position', required: true },
    areaId: { type: ObjectId, ref: 'Area', required: true, index: true },
    managerUserId: { type: ObjectId, ref: 'User', default: null },
    globalRole: { type: String, enum: ['admin', 'user'], default: 'user' },
    systemAccount: { type: Boolean, default: false }, // protected "Administrador Control", managed from .env only
    pinHash: { type: String, default: null },
    pinFailedCount: { type: Number, default: 0 },
    pinLockedUntil: { type: Date, default: null },
    pinLockouts: { type: [Date], default: [] }, // lockout times, for "3 lockouts in 24 h"
    pinAdminLocked: { type: Boolean, default: false },
    pinChangedAt: { type: Date, default: null },
    mustSetPin: { type: Boolean, default: true },
    otpSends: { type: [Date], default: [] }, // OTP throttling (spec §11.2)
    otpResends: { type: [Date], default: [] },
    signatureImage: {
      type: new Schema(
        {
          path: String,
          sha256: String,
          widthPx: Number,
          heightPx: Number,
          source: { type: String, enum: ['drawn', 'uploaded'] },
          updatedAt: Date,
        },
        { _id: false },
      ),
      default: null,
    },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);
export const User = model('User', userSchema, 'users');

const signatureImageSchema = new Schema({
  userId: { type: ObjectId, ref: 'User', required: true, index: true },
  path: String,
  sha256: String,
  source: { type: String, enum: ['drawn', 'uploaded'] },
  createdAt: { type: Date, default: Date.now },
});
signatureImageSchema.index({ userId: 1, sha256: 1 });
export const SignatureImage = model('SignatureImage', signatureImageSchema, 'signatureImages');

// ---------------------------------------------------------------- roles, types, apps
const signatureRoleSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, match: ROLE_KEY_REGEX },
    label: { type: String, required: true, trim: true },
    holderUserId: { type: ObjectId, ref: 'User', required: true },
    delegateUserId: { type: ObjectId, ref: 'User', default: null },
    delegateFrom: { type: Date, default: null },
    delegateUntil: { type: Date, default: null },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);
export const SignatureRole = model('SignatureRole', signatureRoleSchema, 'signatureRoles');

const documentTypeSchema = new Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true, match: /^[A-Z0-9_]{2,40}$/ },
    name: { type: String, required: true, trim: true },
    defaultExpiryDays: { type: Number, default: 15, min: 1, max: 90 },
    reminderEveryHours: { type: Number, default: 48, min: 1 },
    maxReminders: { type: Number, default: 3, min: 0 },
    requiresNom151: { type: Boolean, default: false },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);
export const DocumentType = model('DocumentType', documentTypeSchema, 'documentTypes');

const appSchema = new Schema(
  {
    name: { type: String, required: true, unique: true, trim: true, match: /^[a-z0-9-]{3,60}$/ },
    keyPrefix: String,
    apiKeyHash: { type: String, index: true },
    previousKeyHash: { type: String, default: null, index: true },
    previousKeyValidUntil: { type: Date, default: null },
    allowedDocTypes: { type: [String], default: [] },
    webhookUrl: { type: String, default: null },
    webhookSecret: String, // encrypted (AES-256-GCM)
    pushFileInWebhook: { type: Boolean, default: false },
    active: { type: Boolean, default: true },
    rotatedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
export const App = model('App', appSchema, 'apps');

// ---------------------------------------------------------------- documents
const anchorSchema = new Schema(
  {
    key: String,
    roleKey: String,
    page: Number, // 1-based
    x: Number,
    y: Number,
    w: Number,
    h: Number,
    origin: { type: String, enum: ['text', 'manual'] },
  },
  { _id: false },
);

const documentSchema = new Schema(
  {
    code: { type: String, required: true, unique: true },
    title: { type: String, required: true, minlength: 3, maxlength: 200 },
    typeCode: { type: String, required: true },
    ownerUserId: { type: ObjectId, ref: 'User', default: null }, // null = calling app service identity
    source: {
      kind: { type: String, enum: ['portal', 'api'], required: true },
      appId: { type: ObjectId, ref: 'App', default: undefined },
      externalRef: { type: String, default: undefined },
    },
    status: {
      type: String,
      enum: ['processing', 'failed', 'ready', 'pending', 'completed', 'cancelled', 'deletion_requested', 'scheduled_purge', 'purged'],
      default: 'processing',
    },
    original: { path: String, filename: String, mime: String, sizeBytes: Number, sha256: String },
    pageCount: Number,
    anchors: { type: [anchorSchema], default: [] },
    currentVersion: { type: Number, default: 0 },
    workingPath: String,
    storageDir: String,
    expiresAt: Date,
    pendingSlotsRequest: { type: Schema.Types.Mixed, default: null }, // API "slots" to create after prepare
    hasPriorDigitalSignatures: { type: Boolean, default: false },
    lock: { type: new Schema({ by: String, at: Date }, { _id: false }), default: null },
    failure: { type: new Schema({ code: String, message: String, details: Schema.Types.Mixed, at: Date }, { _id: false }), default: null },
    deletion: {
      type: new Schema({ requestId: ObjectId, state: String, previousStatus: String, deletedAt: Date }, { _id: false }),
      default: null,
    },
    cancelReason: { type: String, default: null },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
documentSchema.index({ ownerUserId: 1, createdAt: -1 });
documentSchema.index(
  { 'source.appId': 1, 'source.externalRef': 1 },
  { unique: true, partialFilterExpression: { 'source.externalRef': { $type: 'string' } } },
);
documentSchema.index({ status: 1, expiresAt: 1 });
documentSchema.index({ title: 'text', code: 'text' });
export const Document = model('Document', documentSchema, 'documents');

const documentVersionSchema = new Schema({
  documentId: { type: ObjectId, ref: 'Document', required: true },
  number: { type: Number, required: true },
  path: String,
  sha256: String,
  workingSha256: String,
  prevSha256: { type: String, default: null },
  cause: { type: String, enum: ['prepare', 'signature'] },
  signatureId: { type: String, default: null },
  sizeBytes: Number,
  createdAt: { type: Date, default: Date.now },
});
documentVersionSchema.index({ documentId: 1, number: 1 }, { unique: true });
documentVersionSchema.index({ sha256: 1 });
insertOnly(documentVersionSchema);
export const DocumentVersion = model('DocumentVersion', documentVersionSchema, 'documentVersions');

const slotSchema = new Schema({
  documentId: { type: ObjectId, ref: 'Document', required: true, index: true },
  anchorKey: { type: String, required: true },
  roleKey: { type: String, required: true },
  resolvedUserId: { type: ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['pending', 'signed', 'cancelled', 'expired'], default: 'pending' },
  requestedBy: { type: { type: String, enum: ['user', 'app', 'system'] }, id: String },
  requestedAt: { type: Date, default: Date.now },
  remindersSent: { type: Number, default: 0 },
  lastReminderAt: { type: Date, default: null },
  signatureId: { type: String, default: null },
  closedAt: { type: Date, default: null },
  // Set while a confirmed signature is being processed by the worker (spec §12.1 "signing" lock).
  signing: { type: new Schema({ batchId: String, at: Date }, { _id: false }), default: null },
});
slotSchema.index({ resolvedUserId: 1, status: 1 });
slotSchema.index(
  { documentId: 1, anchorKey: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ['pending', 'signed'] } } },
);
export const SignatureSlot = model('SignatureSlot', slotSchema, 'signatureSlots');

const signatureSchema = new Schema({
  _id: { type: String }, // public id, 22-char base62
  shortCode: { type: String, index: true },
  documentId: { type: ObjectId, ref: 'Document', required: true, index: true },
  slotId: { type: ObjectId, ref: 'SignatureSlot', required: true },
  userId: { type: ObjectId, ref: 'User', required: true },
  snapshot: { z: String, fullName: String, positionTitle: String, areaName: String, roleKey: String, roleLabel: String },
  anchorKey: String,
  signedAt: Date,
  versionBefore: Number,
  versionAfter: Number,
  hashBefore: String,
  hashAfter: String,
  signatureImageSha256: String,
  consentText: String,
  auth: { method: String, otpChallengeId: String },
  client: { ip: String, userAgent: String },
  batchId: { type: String, default: null },
});
insertOnly(signatureSchema);
export const Signature = model('Signature', signatureSchema, 'signatures');

// ---------------------------------------------------------------- auth
const otpSchema = new Schema({
  userId: { type: ObjectId, ref: 'User', required: true, index: true },
  purpose: { type: String, enum: ['login', 'sign', 'pin_setup', 'pin_change', 'admin'], required: true },
  slotIds: { type: [ObjectId], default: [] },
  context: { type: Schema.Types.Mixed, default: null }, // e.g. admin action binding
  codeHash: String,
  salt: String,
  expiresAt: Date,
  attempts: { type: Number, default: 0 },
  resends: { type: Number, default: 0 },
  lastSentAt: Date,
  usedAt: { type: Date, default: null },
  deliveredAt: { type: Date, default: null },
  channel: { type: String, default: null },
  createdAt: { type: Date, default: Date.now },
});
otpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 3600 });
export const OtpChallenge = model('OtpChallenge', otpSchema, 'otpChallenges');

const sessionSchema = new Schema({
  tokenHash: { type: String, required: true, unique: true },
  userId: { type: ObjectId, ref: 'User', required: true, index: true },
  csrfToken: String,
  idleMinutes: { type: Number, default: null },
  createdAt: { type: Date, default: Date.now },
  lastSeenAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true },
  ip: String,
  userAgent: String,
});
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const Session = model('Session', sessionSchema, 'sessions');

const trustedDeviceSchema = new Schema({
  tokenHash: { type: String, required: true, unique: true },
  userId: { type: ObjectId, ref: 'User', required: true },
  expiresAt: { type: Date, required: true },
});
trustedDeviceSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const TrustedDevice = model('TrustedDevice', trustedDeviceSchema, 'trustedDevices');

// ---------------------------------------------------------------- audit
const auditSchema = new Schema({
  seq: { type: Number, required: true, unique: true },
  ts: { type: Date, required: true },
  actor: { type: { type: String }, id: String, z: String },
  action: { type: String, required: true, index: true },
  target: { type: { type: String }, id: String },
  details: { type: Schema.Types.Mixed, default: {} },
  ip: { type: String, default: null },
  prevHash: String,
  hash: String,
}, { minimize: false }); // keep empty `details` so the stored entry hashes exactly as written
auditSchema.index({ 'target.type': 1, 'target.id': 1, seq: 1 });
auditSchema.index({ ts: -1 });
insertOnly(auditSchema);
export const AuditLog = model('AuditLog', auditSchema, 'auditLog');

// ---------------------------------------------------------------- operations
const deletionRequestSchema = new Schema(
  {
    documentId: { type: ObjectId, ref: 'Document', required: true, index: true },
    requestedBy: { type: ObjectId, ref: 'User', required: true },
    reason: { type: String, required: true, minlength: 20 },
    state: { type: String, enum: ['requested', 'approved', 'rejected', 'scheduled', 'purged', 'restored'], default: 'requested' },
    approvals: { type: [{ userId: ObjectId, at: Date, _id: false }], default: [] },
    rejectedBy: { type: ObjectId, default: null },
    purgeAt: { type: Date, default: null },
  },
  { timestamps: true },
);
export const DeletionRequest = model('DeletionRequest', deletionRequestSchema, 'deletionRequests');

const webhookDeliverySchema = new Schema(
  {
    appId: { type: ObjectId, ref: 'App', required: true },
    documentId: { type: ObjectId, ref: 'Document', default: null },
    deliveryId: { type: String, required: true, unique: true },
    event: String,
    payload: Schema.Types.Mixed,
    attempts: { type: Number, default: 0 },
    lastStatus: { type: Number, default: null },
    lastError: { type: String, default: null },
    nextRetryAt: { type: Date, default: Date.now },
    state: { type: String, enum: ['pending', 'delivered', 'failed'], default: 'pending' },
  },
  { timestamps: true },
);
webhookDeliverySchema.index({ state: 1, nextRetryAt: 1 });
webhookDeliverySchema.index({ appId: 1, documentId: 1, createdAt: 1 });
export const WebhookDelivery = model('WebhookDelivery', webhookDeliverySchema, 'webhookDeliveries');

const idempotencySchema = new Schema({
  appId: { type: ObjectId, required: true },
  key: { type: String, required: true },
  requestHash: String,
  status: Number,
  response: Schema.Types.Mixed,
  createdAt: { type: Date, default: Date.now, expires: 24 * 3600 },
});
idempotencySchema.index({ appId: 1, key: 1 }, { unique: true });
export const IdempotencyKey = model('IdempotencyKey', idempotencySchema, 'idempotencyKeys');

const signBatchSchema = new Schema({
  _id: { type: String }, // batchId (UUID), also the jobId returned to the portal
  userId: { type: ObjectId, required: true, index: true },
  otpChallengeId: String,
  client: { ip: String, userAgent: String },
  items: [
    {
      _id: false,
      slotId: ObjectId,
      documentId: ObjectId,
      status: { type: String, enum: ['queued', 'signed', 'failed'], default: 'queued' },
      errorCode: String,
      errorMessage: String,
      signatureId: String,
      version: Number,
      consent: String, // exact consent text shown to the signer (spec §12.4)
    },
  ],
  createdAt: { type: Date, default: Date.now, expires: 7 * 24 * 3600 },
});
export const SignBatch = model('SignBatch', signBatchSchema, 'signBatches');

const integrityAlertSchema = new Schema({
  documentId: { type: ObjectId, default: null, index: true },
  versionNumber: Number,
  kind: { type: String, enum: ['file_hash_mismatch', 'file_missing', 'audit_chain_break'] },
  details: Schema.Types.Mixed,
  detectedAt: { type: Date, default: Date.now },
  resolvedAt: { type: Date, default: null },
});
export const IntegrityAlert = model('IntegrityAlert', integrityAlertSchema, 'integrityAlerts');

// Questions typed to OTTO (the help robot) that it could not answer. Anonymous on purpose: they only
// show which FAQs are missing. Long numbers and e-mails are masked before saving; kept 180 days.
export const OTTO_RESULTS = ['no_match', 'none_of_suggestions', 'wrong_answer'];
const ottoQuestionSchema = new Schema({
  text: { type: String, required: true, maxlength: 200 },
  result: { type: String, enum: OTTO_RESULTS, required: true },
  route: { type: String, maxlength: 120, default: '' },
  suggestions: { type: [String], default: [] },
  lang: { type: String, enum: ['es', 'en'], default: 'es' },
  reviewed: { type: Boolean, default: false },
  reviewedAt: { type: Date, default: null },
  reviewedBy: { type: ObjectId, ref: 'User', default: null },
  createdAt: { type: Date, default: Date.now, expires: 180 * 24 * 3600 },
});
ottoQuestionSchema.index({ reviewed: 1, createdAt: -1 });
export const OttoQuestion = model('OttoQuestion', ottoQuestionSchema, 'ottoQuestions');

const counterSchema = new Schema({ _id: String, seq: { type: Number, default: 0 } });
export const Counter = model('Counter', counterSchema, 'counters');

export async function nextSeq(name) {
  const c = await Counter.findOneAndUpdate({ _id: name }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' });
  return c.seq;
}

const settingsSchema = new Schema(
  {
    _id: { type: String, default: 'global' },
    maxUploadMb: { type: Number, default: 25 },
    twoAdminDeletion: { type: Boolean, default: true },
    softDeleteDays: { type: Number, default: 30 },
    brand: { logoInStamp: { type: Boolean, default: false } },
    lastIntegrityCheck: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true },
);
export const Settings = model('Settings', settingsSchema, 'settings');

export async function getSettings() {
  return (await Settings.findById('global').lean()) || (await Settings.create({ _id: 'global' })).toObject();
}
