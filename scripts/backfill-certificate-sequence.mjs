/**
 * Write siteCalibrations.certificateSequence from the trailing number
 * of certificateNumber. Skips documents that already have the same value.
 *
 * Dry run (default):
 *   npm run backfill:certificate-sequence
 *
 * Apply:
 *   npm run backfill:certificate-sequence -- --execute
 *
 * Auth: FIREBASE_SERVICE_ACCOUNT_PATH, GOOGLE_APPLICATION_CREDENTIALS,
 * or a gcloud user access token (Firestore REST).
 */

import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { initializeApp, cert, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const execute = process.argv.includes('--execute');
const PROJECT_ID = process.env.GCLOUD_PROJECT?.trim() || process.env.GOOGLE_CLOUD_PROJECT?.trim() || 'yesgatc';
const COMMIT_URL = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents:commit`;
const QUERY_URL = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents:runQuery`;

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

function tryInitAdminSdk() {
  const path = process.env.FIREBASE_SERVICE_ACCOUNT_PATH?.trim();
  if (path && existsSync(path)) {
    initializeApp({ credential: cert(JSON.parse(readFileSync(path, 'utf8'))), projectId: PROJECT_ID });
    console.log(`Auth: service account (${path})`);
    return getFirestore();
  }
  const adc = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (adc && existsSync(adc)) {
    initializeApp({ credential: applicationDefault(), projectId: PROJECT_ID });
    console.log('Auth: GOOGLE_APPLICATION_CREDENTIALS');
    return getFirestore();
  }
  return null;
}

function parseSequence(certificateNumber) {
  const tail = String(certificateNumber || '').trim().split('/').pop() ?? '';
  if (!/^\d+$/.test(tail)) return null;
  const sequence = Number(tail);
  return Number.isFinite(sequence) && sequence > 0 ? sequence : null;
}

function sequenceFromFields(fields) {
  const raw = fields?.certificateSequence;
  if (!raw) return null;
  if ('integerValue' in raw) {
    const value = Number(raw.integerValue);
    return Number.isFinite(value) ? value : null;
  }
  return null;
}

function numberFromFields(fields) {
  const raw = fields?.certificateNumber;
  if (raw && 'stringValue' in raw) return raw.stringValue || '';
  return '';
}

function statusFromFields(fields) {
  const raw = fields?.status;
  if (raw && 'stringValue' in raw) return raw.stringValue || '';
  return '';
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

async function loadRows(token) {
  const rows = [];
  let cursor = null;
  do {
    const structuredQuery = {
      from: [{ collectionId: 'siteCalibrations' }],
      select: {
        fields: [
          { fieldPath: 'certificateNumber' },
          { fieldPath: 'certificateSequence' },
          { fieldPath: 'status' },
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
  let already = 0;
  let unparsed = 0;
  let certifiedUnparsed = 0;
  let certifiedWithNumberMissing = 0;
  for (const document of documents) {
    const fields = document.fields || {};
    const certificateNumber = numberFromFields(fields);
    const sequence = parseSequence(certificateNumber);
    const status = statusFromFields(fields);
    const current = sequenceFromFields(fields);
    if (!certificateNumber.trim() || sequence == null) {
      if (certificateNumber.trim()) {
        unparsed += 1;
        if (status === 'certified') certifiedUnparsed += 1;
      }
      continue;
    }
    if (current === sequence) {
      already += 1;
      continue;
    }
    if (status === 'certified') certifiedWithNumberMissing += 1;
    writes.push({
      update: {
        name: document.name,
        fields: { certificateSequence: { integerValue: String(sequence) } },
      },
      updateMask: { fieldPaths: ['certificateSequence'] },
      currentDocument: { exists: true },
    });
  }
  return { writes, already, unparsed, certifiedUnparsed, certifiedWithNumberMissing };
}

async function commitWrites(token, writes) {
  const CHUNK = 200;
  for (let i = 0; i < writes.length; i += CHUNK) {
    await restJson('POST', COMMIT_URL, token, { writes: writes.slice(i, i + CHUNK) });
    console.log(`Committed ${Math.min(i + CHUNK, writes.length)} / ${writes.length}`);
  }
}

async function runViaRest(token) {
  console.log('Auth: gcloud user access token (Firestore REST)');
  console.log(execute ? `EXECUTE — project ${PROJECT_ID}` : `DRY RUN — project ${PROJECT_ID}`);
  const documents = await loadRows(token);
  const plan = planWrites(documents);
  console.log(`siteCalibrations read: ${documents.length}`);
  console.log(`  would write certificateSequence: ${plan.writes.length}`);
  console.log(`  already set: ${plan.already}`);
  console.log(`  certificate number not a trailing integer: ${plan.unparsed} (certified ${plan.certifiedUnparsed})`);
  console.log(`  certified with a number still missing a sequence before this run: ${plan.certifiedWithNumberMissing}`);
  if (!execute) {
    console.log('Dry run only. Re-run with --execute to apply.');
    return plan;
  }
  await commitWrites(token, plan.writes);
  const after = planWrites(await loadRows(token));
  console.log(`certified documents with a number still missing certificateSequence: ${after.certifiedWithNumberMissing}`);
  if (after.certifiedWithNumberMissing !== 0) {
    throw new Error(`${after.certifiedWithNumberMissing} certified documents still have no certificateSequence.`);
  }
  return after;
}

async function runViaAdmin(db) {
  console.log(execute ? `EXECUTE — project ${PROJECT_ID}` : `DRY RUN — project ${PROJECT_ID}`);
  const snap = await db.collection('siteCalibrations').select('certificateNumber', 'certificateSequence', 'status').get();
  const writes = [];
  let already = 0;
  let unparsed = 0;
  let certifiedUnparsed = 0;
  let certifiedWithNumberMissing = 0;
  for (const docSnap of snap.docs) {
    const data = docSnap.data() || {};
    const certificateNumber = String(data.certificateNumber || '');
    const sequence = parseSequence(certificateNumber);
    const current = Number.isFinite(data.certificateSequence) ? data.certificateSequence : null;
    if (!certificateNumber.trim() || sequence == null) {
      if (certificateNumber.trim()) {
        unparsed += 1;
        if (data.status === 'certified') certifiedUnparsed += 1;
      }
      continue;
    }
    if (current === sequence) {
      already += 1;
      continue;
    }
    if (data.status === 'certified') certifiedWithNumberMissing += 1;
    writes.push({ ref: docSnap.ref, sequence });
  }
  console.log(`siteCalibrations read: ${snap.size}`);
  console.log(`  would write certificateSequence: ${writes.length}`);
  console.log(`  already set: ${already}`);
  console.log(`  certificate number not a trailing integer: ${unparsed} (certified ${certifiedUnparsed})`);
  console.log(`  certified with a number still missing a sequence before this run: ${certifiedWithNumberMissing}`);
  if (!execute) {
    console.log('Dry run only. Re-run with --execute to apply.');
    return;
  }
  const CHUNK = 200;
  for (let i = 0; i < writes.length; i += CHUNK) {
    const batch = db.batch();
    for (const item of writes.slice(i, i + CHUNK)) {
      batch.update(item.ref, { certificateSequence: item.sequence });
    }
    await batch.commit();
    console.log(`Committed ${Math.min(i + CHUNK, writes.length)} / ${writes.length}`);
  }
  const check = await db.collection('siteCalibrations').where('status', '==', 'certified').select('certificateNumber', 'certificateSequence').get();
  let still = 0;
  for (const docSnap of check.docs) {
    const data = docSnap.data() || {};
    if (parseSequence(data.certificateNumber) != null && !Number.isFinite(data.certificateSequence)) still += 1;
  }
  console.log(`certified documents with a number still missing certificateSequence: ${still}`);
  if (still !== 0) {
    throw new Error(`${still} certified documents still have no certificateSequence.`);
  }
}

const adminDb = tryInitAdminSdk();
if (adminDb) {
  await runViaAdmin(adminDb);
} else {
  await runViaRest(gcloudAccessToken());
}
