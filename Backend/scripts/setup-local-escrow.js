import fs from 'fs';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const envPath = path.resolve(__dirname, '..', '.env');

const esc = (s) => s.replace(/\r?\n/g, '\\n');

const upsert = (src, key, value) => {
  const re = new RegExp(`^${key}=.*$`, 'm');
  const line = `${key}=${value}`;
  if (re.test(src)) {
    return src.replace(re, line);
  }
  return `${src.trimEnd()}\n${line}\n`;
};

const main = () => {
  if (!fs.existsSync(envPath)) {
    throw new Error(`.env not found at ${envPath}`);
  }

  let env = fs.readFileSync(envPath, 'utf8');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 4096,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });

  env = upsert(env, 'ESCROW_ENABLED', 'true');
  env = upsert(env, 'ESCROW_KMS_PROVIDER', 'local');
  env = upsert(env, 'ADMIN_ESCROW_KEY_ID', 'default-v1');
  env = upsert(env, 'ADMIN_ESCROW_PUBLIC_KEY_PEM', esc(publicKey));
  env = upsert(env, 'ADMIN_ESCROW_PRIVATE_KEY_PEM', esc(privateKey));

  fs.writeFileSync(envPath, env);
  console.log('Local escrow configured in Backend/.env');
};

main();
