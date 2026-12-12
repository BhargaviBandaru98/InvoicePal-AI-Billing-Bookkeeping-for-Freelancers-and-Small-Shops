// The file bucket's CORS rule (D20): the web app PUTs voice notes and photos straight to storage with a signed link,
// so the bucket must allow a PUT with a Content-Type header from the app's origins (CORS_ORIGINS), and nothing else.
// Shows the bucket's current rules and the new one; changes the bucket only with --apply. Prints no key.
// Usage: npm run storage:cors [-- --apply]
import { GetBucketCorsCommand, PutBucketCorsCommand, type CORSRule } from '@aws-sdk/client-s3';
import { loadEnv, s3Config } from '../src/config/env.js';
import { createS3Client } from '../src/files/store.js';
import { createLogger } from '../src/logger.js';

const logger = createLogger('info', 'api');
const env = loadEnv();
const config = s3Config(env);

if (!config) {
  logger.error('S3 is not set up in .env: set S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY and S3_BUCKET');
  process.exitCode = 1;
} else if (env.CORS_ORIGINS.length === 0) {
  logger.error('CORS_ORIGINS is empty in .env: list the web app origins, e.g. http://localhost:8090');
  process.exitCode = 1;
} else {
  const client = createS3Client(config);
  const rule: CORSRule = {
    ID: 'invoicepal-uploads',
    AllowedOrigins: env.CORS_ORIGINS,
    AllowedMethods: ['PUT'],
    AllowedHeaders: ['content-type'],
    MaxAgeSeconds: 3600,
  };
  let current: CORSRule[] = [];
  try {
    current = (await client.send(new GetBucketCorsCommand({ Bucket: config.bucket }))).CORSRules ?? [];
  } catch (err) {
    // No rules yet is an error in the S3 API (B2 spells it NoSuchCorsConfiguration).
    if (!(err instanceof Error && err.name.toLowerCase() === 'nosuchcorsconfiguration')) throw err;
  }
  logger.info({ bucket: config.bucket, current, new: [rule] }, 'bucket CORS rules');
  if (process.argv.includes('--apply')) {
    await client.send(new PutBucketCorsCommand({ Bucket: config.bucket, CORSConfiguration: { CORSRules: [rule] } }));
    logger.info({ bucket: config.bucket }, 'CORS rule set; the rules above were replaced');
  } else {
    logger.info('nothing changed; run again with --apply to set the new rule');
  }
  client.destroy();
}
