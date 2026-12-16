import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { SiteCalibration } from '../types.ts';
import { verificationListStatusCounts } from './verificationListGrouping.ts';
import { tallyVerificationTypeFilters } from './verificationRequest.ts';
import { verificationListCollapsedForCounts } from './verificationListGrouping.ts';

function rec(
  overrides: Partial<SiteCalibration> & Pick<SiteCalibration, 'id'>,
): SiteCalibration {
  return {
    serialNumber: `SN-${overrides.id}`,
    customerName: 'Accurate Trade',
    verificationType: 'OV',
    status: 'certified',
    rcId: 'rc-1',
    ...overrides,
  } as SiteCalibration;
}

const filters = { statusFilter: 'all' as const, typeFilter: 'all' as const };

describe('verificationListStatusCounts', () => {
  it('counts one row per serial, and keeps every pending RC job', () => {
    const certA = rec({
      id: 'c1',
      serialNumber: 'S1',
      certificateNumber: 'C-1',
      certificatePdfUrl: 'https://files/a.pdf',
    });
    const certB = rec({
      id: 'c2',
      serialNumber: 'S1',
      certificateNumber: 'C-2',
      certificatePdfUrl: 'https://files/b.pdf',
    });
    const rejected = rec({ id: 'r1', status: 'rejected', serialNumber: 'S2' });
    const failOld = rec({
      id: 'f1',
      status: 'submitted',
      pipelineFailedPhase: 'submit',
      serialNumber: 'S3',
    });
    const failA = rec({
      id: 'f2',
      status: 'submitted',
      pipelineFailedPhase: 'submit',
      serialNumber: 'S4',
    });
    const failB = rec({
      id: 'f3',
      status: 'submitted',
      pipelineFailedPhase: 'submit',
      serialNumber: 'S4',
    });
    const pendingA = rec({ id: 'p1', status: 'pending_rc', serialNumber: 'S5' });
    const pendingB = rec({ id: 'p2', status: 'pending_rc', serialNumber: 'S5' });

    const all = [certA, certB, rejected, failOld, failA, failB, pendingA, pendingB];
    const durationScoped = all.filter(row => row.id !== 'f1');
    const counts = verificationListStatusCounts(durationScoped, all, filters);

    assert.equal(counts.certified, 1);
    assert.equal(counts.rejected, 1);
    assert.equal(counts.failed_submit, 2);
    assert.equal(counts.pending_rc, 2);
    assert.equal(
      tallyVerificationTypeFilters(
        verificationListCollapsedForCounts(durationScoped, filters, 'type'),
      ).OV,
      4,
    );
  });
});
