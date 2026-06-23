import 'dotenv/config';
import mongoose from 'mongoose';
import User from '../Models/Usermodel.js';
import { isAllowedEmailDomain, normalizeEmail } from '../services/emailPolicy.js';
import { logAuditEvent } from '../services/audit.js';

const parseArgs = (argv) => {
  const options = {
    action: null,
    email: null,
    actorEmail: null,
    dryRun: false,
    allowLastAdminDemotion: false,
    json: false
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] || '').trim();
    const next = argv[i + 1];

    if (arg === '--action' && next) {
      options.action = String(next).trim().toLowerCase();
      i += 1;
      continue;
    }

    if (arg === '--email' && next) {
      options.email = normalizeEmail(next);
      i += 1;
      continue;
    }

    if (arg === '--actor-email' && next) {
      options.actorEmail = normalizeEmail(next);
      i += 1;
      continue;
    }

    if (arg === '--dry-run') {
      options.dryRun = true;
      continue;
    }

    if (arg === '--allow-last-admin-demotion') {
      options.allowLastAdminDemotion = true;
      continue;
    }

    if (arg === '--json') {
      options.json = true;
      continue;
    }
  }

  return options;
};

const printUsage = () => {
  console.log('Admin user manager');
  console.log('');
  console.log('Usage:');
  console.log('  node scripts/admin-user-manager.js --action list [--json]');
  console.log('  node scripts/admin-user-manager.js --action status --email <email> [--json]');
  console.log('  node scripts/admin-user-manager.js --action promote --email <email> [--actor-email <email>] [--dry-run] [--json]');
  console.log('  node scripts/admin-user-manager.js --action demote --email <email> [--actor-email <email>] [--dry-run] [--allow-last-admin-demotion] [--json]');
  console.log('');
  console.log('Policy: only one non-deleted admin account is allowed at a time.');
};

const connectDatabase = async () => {
  const mongoUri = process.env.MONGO_URI;
  if (!mongoUri) {
    throw new Error('MONGO_URI is not set in environment variables');
  }

  await mongoose.connect(mongoUri, {
    serverSelectionTimeoutMS: 15000,
    socketTimeoutMS: 45000,
    maxPoolSize: 5,
    minPoolSize: 1
  });
};

const formatUser = (user) => ({
  id: String(user?._id || ''),
  email: String(user?.email || ''),
  role: String(user?.role || 'user'),
  isActive: Boolean(user?.isActive),
  isDeleted: Boolean(user?.isDeleted)
});

const ensureActionAllowed = (action) => {
  const allowed = new Set(['list', 'status', 'promote', 'demote']);
  if (!allowed.has(action)) {
    throw new Error('Invalid --action. Allowed: list, status, promote, demote');
  }
};

const requireEmailForAction = (action, email) => {
  if (action === 'list') return;
  if (!email) {
    throw new Error('--email is required for this action');
  }
};

const output = (payload, asJson) => {
  if (asJson) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }
  console.log(payload);
};

const main = async () => {
  const options = parseArgs(process.argv.slice(2));

  if (!options.action) {
    printUsage();
    process.exitCode = 1;
    return;
  }

  ensureActionAllowed(options.action);
  requireEmailForAction(options.action, options.email);

  const action = options.action;
  const actorEmail = options.actorEmail || normalizeEmail(process.env.ADMIN_SEED_EMAIL || 'system@local');

  await connectDatabase();

  try {
    if (action === 'list') {
      const admins = await User.find({ role: 'admin' })
        .select('email role isActive isDeleted createdAt updatedAt')
        .sort({ email: 1 })
        .lean();

      output({
        success: true,
        count: admins.length,
        admins: admins.map(formatUser)
      }, options.json);
      return;
    }

    const user = await User.findOne({ email: options.email })
      .select('email role isActive isDeleted')
      .lean();

    if (!user) {
      throw new Error('User not found for provided email');
    }

    if (action === 'status') {
      output({
        success: true,
        user: formatUser(user)
      }, options.json);
      return;
    }

    if (!isAllowedEmailDomain(options.email)) {
      throw new Error('Target user email domain is not allowed by ALLOWED_EMAIL_DOMAINS policy');
    }

    if (action === 'promote') {
      if (user.role === 'admin') {
        output({ success: true, message: 'User is already admin', user: formatUser(user) }, options.json);
        return;
      }

      const existingAdmin = await User.findOne({
        role: 'admin',
        isDeleted: false,
        email: { $ne: options.email }
      }).select('email role isActive isDeleted').lean();

      if (existingAdmin) {
        throw new Error(`Admin role already assigned to ${existingAdmin.email}. Demote that account first.`);
      }

      if (options.dryRun) {
        output({
          success: true,
          dryRun: true,
          message: 'Promotion check passed. No changes applied.',
          before: formatUser(user),
          after: { ...formatUser(user), role: 'admin', isActive: true, isDeleted: false }
        }, options.json);
        return;
      }

      const updated = await User.findOneAndUpdate(
        { email: options.email },
        { $set: { role: 'admin', isActive: true, isDeleted: false } },
        { new: true }
      ).select('email role isActive isDeleted');

      await logAuditEvent({
        userId: String(updated._id),
        actorEmail,
        entityType: 'user',
        entityId: String(updated._id),
        action: 'admin_role_promoted',
        metadata: {
          targetEmail: updated.email,
          actorEmail,
          source: 'admin-user-manager-cli'
        }
      });

      output({ success: true, message: 'User promoted to admin', user: formatUser(updated) }, options.json);
      return;
    }

    if (action === 'demote') {
      if (user.role !== 'admin') {
        output({ success: true, message: 'User is already non-admin', user: formatUser(user) }, options.json);
        return;
      }

      if (!options.allowLastAdminDemotion) {
        const activeAdminCount = await User.countDocuments({ role: 'admin', isActive: true, isDeleted: false });
        const targetIsActiveAdmin = Boolean(user.isActive && !user.isDeleted);

        if (targetIsActiveAdmin && activeAdminCount <= 1) {
          throw new Error('Refusing to demote the last active admin. Use --allow-last-admin-demotion to override intentionally.');
        }
      }

      if (options.dryRun) {
        output({
          success: true,
          dryRun: true,
          message: 'Demotion check passed. No changes applied.',
          before: formatUser(user),
          after: { ...formatUser(user), role: 'user' }
        }, options.json);
        return;
      }

      const updated = await User.findOneAndUpdate(
        { email: options.email },
        { $set: { role: 'user' } },
        { new: true }
      ).select('email role isActive isDeleted');

      await logAuditEvent({
        userId: String(updated._id),
        actorEmail,
        entityType: 'user',
        entityId: String(updated._id),
        action: 'admin_role_demoted',
        metadata: {
          targetEmail: updated.email,
          actorEmail,
          source: 'admin-user-manager-cli'
        }
      });

      output({ success: true, message: 'User demoted from admin', user: formatUser(updated) }, options.json);
    }
  } finally {
    await mongoose.disconnect();
  }
};

main().catch((error) => {
  console.error('[admin-user-manager] Error:', error.message || error);
  process.exitCode = 1;
});
