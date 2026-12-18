/**
 * Composite indexes skip a document when an indexed field was never written.
 * Signer queue: certified sequence > 2304 with no signed PDF must store
 * signedCertificatePdfUrl as "". Image stamp also needs
 * imageSignedCertificatePdfUrl as "". Upload queue: a signed PDF that is not yet
 * on eMAAP must store emaapSignedPdfUploadedAt as "".
 *
 * Dry run (default):
 *   npm run backfill:signer-sentinels
 *
 * Apply:
 *   npm run backfill:signer-sentinels -- --execute
 */

import { execFileSync } from 'node:child_process';

const execute = process.argv.includes('--execute');
const PROJECT_ID = process.env.GCLOUD_PROJECT?.trim() || process.env.GOOGLE_CLOUD_PROJECT?.trim() || 'yesgatc';
const COMMIT_URL = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents:commit`;
const QUERY_URL = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents:runQuery`;
const SIGNER_SEQUENCE_AFTER = 2304;

function gcloudAccessToken() {
  const account = process.env.GCLOUD_ACCOUNT?.trim();
  const args = ['auth', 'print-access-token'];
  if (account) args.push(`--account=${account}`);
  try {
    return execFileSync('gcloud.cmd', args, { encoding: 'utf8', shell: true }).trim();
  } catch {
    return execFileSync('gcloud', args, { encoding: 'utf8', shell: true }).trim();
  }
}

async function restJson(method, url, token, body) {
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${method} ${url} → ${res.status}: ${text.slice(0, 500)}`);
  }
  return text ? JSON.parse(text) : {};
}

function stringField(fields, name) {
  const raw = fields?.[name];
  if (!raw || 'nullValue' in raw) return '';
  if ('stringValue' in raw) return raw.stringValue || '';
  return '';
}

function needsEmptyString(fields, name) {
  const raw = fields?.[name];
  if (!raw || 'nullValue' in raw) return true;
  if ('stringValue' in raw) {
    const value = raw.stringValue || '';
    return value !== '' && !value.trim();
  }
  return false;
}

function sequenceOf(fields) {
  const raw = fields?.certificateSequence;
  if (raw && 'integerValue' in raw) {
    const value = Number(raw.integerValue);
    if (Number.isFinite(value) && value > 0) return value;
  }
  const tail = stringField(fields, 'certificateNumber').trim().split('/').pop() ?? '';
  if (!/^\d+$/.test(tail)) return null;
  const sequence = Number(tail);
  return sequence > 0 ? sequence : null;
}

async function loadRows(token) {
  const rows = [];
  let cursor = null;
  do {
    const structuredQuery = {
      from: [{ collectionId: 'siteCalibrations' }],
      select: {
        fields: [
          { fieldPath: 'status' },
          { fieldPath: 'certificateNumber' },
          { fieldPath: 'certificateSequence' },
          { fieldPath: 'signedCertificatePdfUrl' },
          { fieldPath: 'imageSignedCertificatePdfUrl' },
          { fieldPath: 'emaapSignedPdfUploadedAt' },
        ],
      },
      orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
      limit: 300,
    };
    if (cursor) {
      structuredQuery.startAt = { values: [{ referenceValue: cursor }], before: false };
    }
    const page = await restJson('POST', QUERY_URL, token, { structuredQuery });
    const docs = (Array.isArray(page) ? page : []).filter((row) => row.document);
    if (docs.length === 0) break;
    for (const row of docs) {
      if (cursor && row.document.name === cursor) continue;
      rows.push(row.document);
    }
    const last = docs[docs.length - 1].document.name;
    if (docs.length < 300) break;
    cursor = last;
  } while (cursor);
  return rows;
}

function planWrites(documents) {
  const writes = [];
  let signer = 0;
  let upload = 0;
  for (const document of documents) {
    const fields = document.fields || {};
    if (stringField(fields, 'status') !== 'certified') continue;
    const sequence = sequenceOf(fields);
    if (sequence == null || sequence <= SIGNER_SEQUENCE_AFTER) continue;
    const signedUrl = stringField(fields, 'signedCertificatePdfUrl');
    const patch = {};
    if (!signedUrl.trim()) {
      if (needsEmptyString(fields, 'signedCertificatePdfUrl')) {
        patch.signedCertificatePdfUrl = { stringValue: '' };
        signer += 1;
      }
      if (needsEmptyString(fields, 'imageSignedCertificatePdfUrl')) {
        patch.imageSignedCertificatePdfUrl = { stringValue: '' };
      }
    } else if (needsEmptyString(fields, 'emaapSignedPdfUploadedAt')) {
      patch.emaapSignedPdfUploadedAt = { stringValue: '' };
      upload += 1;
    }
    if (Object.keys(patch).length === 0) continue;
    writes.push({
      update: { name: document.name, fields: patch },
      updateMask: { fieldPaths: Object.keys(patch) },
      currentDocument: { exists: true },
    });
  }
  return { writes, signer, upload };
}

async function commitWrites(token, writes) {
  const CHUNK = 200;
  for (let i = 0; i < writes.length; i += CHUNK) {
    await restJson('POST', COMMIT_URL, token, { writes: writes.slice(i, i + CHUNK) });
    console.log(`Committed ${Math.min(i + CHUNK, writes.length)} / ${writes.length}`);
  }
}

console.log('Auth: gcloud user access token (Firestore REST)');
console.log(execute ? `EXECUTE — project ${PROJECT_ID}` : `DRY RUN — project ${PROJECT_ID}`);
const token = gcloudAccessToken();
const documents = await loadRows(token);
const plan = planWrites(documents);
console.log(`siteCalibrations read: ${documents.length}`);
console.log(`  unsigned certificates that need an empty signedCertificatePdfUrl: ${plan.signer}`);
console.log(`  signed certificates that need an empty emaapSignedPdfUploadedAt: ${plan.upload}`);
if (!execute) {
  console.log('Dry run only. Re-run with --execute to apply.');
} else {
  await commitWrites(token, plan.writes);
  const after = planWrites(await loadRows(token));
  console.log(`remaining unsigned without the empty field: ${after.signer}`);
  console.log(`remaining signed without the empty upload field: ${after.upload}`);
  if (after.signer !== 0 || after.upload !== 0) {
    throw new Error('Sentinel backfill did not finish.');
  }
}
