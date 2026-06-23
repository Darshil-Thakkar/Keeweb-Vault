import 'dotenv/config';
import mongoose from 'mongoose';
import connectDB from '../db/db.js';
import AuditLog from '../Models/Auditlogmodel.js';
import Password from '../Models/Passwordmodel.js';

const hasTitle = (metadata) => {
  const title = metadata?.title;
  return typeof title === 'string' && title.trim().length > 0;
};

const isListEntityId = (entityId) => String(entityId || '').startsWith('list:');

const isObjectId = (value) => mongoose.Types.ObjectId.isValid(String(value || ''));

const parseArgs = () => {
  const args = new Set(process.argv.slice(2));
  return {
    apply: args.has('--apply'),
    limit: (() => {
      const raw = process.argv.find((arg) => arg.startsWith('--limit='));
      if (!raw) return 0;
      const n = Number(raw.split('=')[1]);
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    })()
  };
};

const main = async () => {
  const { apply, limit } = parseArgs();

  await connectDB();

  const query = {
    entityType: 'password',
    $or: [
      { 'metadata.title': { $exists: false } },
      { 'metadata.title': null },
      { 'metadata.title': '' }
    ]
  };

  const projection = { _id: 1, userId: 1, entityId: 1, action: 1, metadata: 1 };

  let cursor = AuditLog.find(query, projection).sort({ occurredAt: -1 }).lean().cursor();

  const passwordTitleCache = new Map();
  const historicalTitleCache = new Map();

  let scanned = 0;
  let skippedList = 0;
  let unresolved = 0;
  let eligible = 0;
  let updated = 0;

  for await (const log of cursor) {
    if (limit > 0 && scanned >= limit) break;
    scanned += 1;

    const entityId = String(log.entityId || '').trim();
    if (!entityId) {
      unresolved += 1;
      continue;
    }

    if (isListEntityId(entityId)) {
      skippedList += 1;
      continue;
    }

    let title = null;

    if (passwordTitleCache.has(entityId)) {
      title = passwordTitleCache.get(entityId);
    } else if (isObjectId(entityId)) {
      const password = await Password.findById(entityId).select('title').lean();
      if (password?.title && String(password.title).trim()) {
        title = String(password.title).trim();
        passwordTitleCache.set(entityId, title);
      }
    }

    if (!title) {
      if (historicalTitleCache.has(entityId)) {
        title = historicalTitleCache.get(entityId);
      } else {
        const titledLog = await AuditLog.findOne(
          {
            entityType: 'password',
            entityId,
            'metadata.title': { $exists: true, $ne: null, $ne: '' }
          },
          { 'metadata.title': 1 }
        )
          .sort({ occurredAt: -1 })
          .lean();

        const knownTitle = String(titledLog?.metadata?.title || '').trim();
        if (knownTitle) {
          title = knownTitle;
          historicalTitleCache.set(entityId, knownTitle);
        }
      }
    }

    if (!title) {
      unresolved += 1;
      continue;
    }

    eligible += 1;

    if (!apply) continue;

    const nextMetadata = {
      ...(log.metadata && typeof log.metadata === 'object' ? log.metadata : {}),
      title
    };

    const result = await AuditLog.updateOne(
      { _id: log._id },
      { $set: { metadata: nextMetadata } }
    );

    if (result.modifiedCount > 0) {
      updated += 1;
    }
  }

  console.log('Backfill summary:');
  console.log(`- mode: ${apply ? 'apply' : 'dry-run'}`);
  console.log(`- scanned: ${scanned}`);
  console.log(`- eligible for title fill: ${eligible}`);
  console.log(`- updated: ${updated}`);
  console.log(`- skipped list entityId: ${skippedList}`);
  console.log(`- unresolved: ${unresolved}`);

  if (!apply) {
    console.log('Dry run only. Re-run with --apply to persist changes.');
  }

  await mongoose.disconnect();
};

main().catch(async (error) => {
  console.error('Backfill failed:', error);
  try {
    await mongoose.disconnect();
  } catch {
    // ignore disconnect errors
  }
  process.exit(1);
});
