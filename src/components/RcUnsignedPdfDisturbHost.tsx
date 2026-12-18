import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, X } from 'lucide-react';
import { useRcScope } from '../lib/roleScope';
import {
  UNSIGNED_PDF_DISTURB_THRESHOLD,
  clearUnsignedPdfDisturbShownThisLaunch,
  hasUnsignedPdfDisturbShownThisLaunch,
  markUnsignedPdfDisturbShownThisLaunch,
  useRcUnsignedPdfCount,
} from '../lib/rcUnsignedPdfPending';
import {
  playUnsignedCertificateWarningNow,
  playUnsignedCertificateWarningOnce,
  resetUnsignedCertificateWarningSession,
} from '../lib/playUnsignedCertificateWarningSound';

function qtyLabelFor(count: number): string {
  if (count <= 0) return '0 certificates';
  return count === 1 ? '1 certificate' : `${count.toLocaleString('en-IN')} certificates`;
}

type PopupProps = {
  count: number;
  disturb: boolean;
  mock?: boolean;
  audience: 'rc' | 'vct';
  /** Shown when opening/downloading a single not-signed certificate. */
  downloadWarn?: boolean;
  onClose: () => void;
  onCancel?: () => void;
};

function UnsignedPdfDisturbPopup({
  count,
  disturb,
  mock,
  audience,
  downloadWarn = false,
  onClose,
  onCancel,
}: PopupProps) {
  const qtyLabel = qtyLabelFor(count);

  useEffect(() => {
    if (downloadWarn) playUnsignedCertificateWarningNow();
    else playUnsignedCertificateWarningOnce();
  }, [downloadWarn]);

  const title = downloadWarn
    ? 'Not signed — download reminder'
    : disturb
      ? 'Verification may be interrupted'
      : 'Action required: signed PDF pending';

  const body = downloadWarn ? (
    <>
      This certificate is marked <strong>Not signed</strong>. Certificate Worker stamps the
      officer signature, then the file waits for the central digital sign before eMAAP upload.
    </>
  ) : audience === 'vct' ? (
    <>
      Your regional centre has <strong>{qtyLabel}</strong> with{' '}
      <strong>No signed PDF</strong>. Certificate Worker stamps the officer signature, then the
      file waits for the central digital sign.
    </>
  ) : (
    <>
      Your centre has <strong>{qtyLabel}</strong> marked <strong>No signed PDF</strong>.
      Certificate Worker stamps the officer signature, then the file waits for the central
      digital sign. Manual file upload is off.
    </>
  );

  return createPortal(
    <div className="rc-unsigned-cert-popup-overlay" role="presentation">
      <div
        className={`rc-unsigned-cert-popup${disturb || downloadWarn ? ' rc-unsigned-cert-popup--disturb' : ''}`}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="rc-unsigned-cert-disturb-title"
        onClick={event => event.stopPropagation()}
      >
        <button
          type="button"
          className="rc-unsigned-cert-popup__close"
          onClick={onCancel ?? onClose}
          aria-label="Dismiss"
        >
          <X size={18} />
        </button>
        <span className="rc-unsigned-cert-popup__icon" aria-hidden>
          <AlertTriangle size={28} strokeWidth={2.2} />
        </span>
        <h2 id="rc-unsigned-cert-disturb-title" className="rc-unsigned-cert-popup__title">
          {title}
        </h2>
        {!downloadWarn ? <p className="rc-unsigned-cert-popup__qty">{qtyLabel}</p> : null}
        <p className="rc-unsigned-cert-popup__text">{body}</p>
        {mock ? (
          <p className="rc-unsigned-cert-popup__mock">Mock disturb preview</p>
        ) : null}
        <div className="rc-unsigned-cert-popup__actions">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {downloadWarn ? 'Continue download' : 'Continue'}
          </button>
          {onCancel ? (
            <button type="button" className="btn btn-secondary" onClick={onCancel}>
              Cancel
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Popup + sound when downloading / opening a not-signed certificate PDF. */
export function UnsignedCertificateDownloadWarn({
  open,
  onContinue,
  onCancel,
}: {
  open: boolean;
  onContinue: () => void;
  onCancel: () => void;
}) {
  const { isVct, isRcAdmin } = useRcScope();
  if (!open) return null;
  return (
    <UnsignedPdfDisturbPopup
      count={1}
      disturb
      downloadWarn
      audience={isVct && !isRcAdmin ? 'vct' : 'rc'}
      onClose={onContinue}
      onCancel={onCancel}
    />
  );
}

/** Layout host: once-per-launch popup when unsigned PDF backlog &gt; 10 (RC + VCT). */
export function RcUnsignedPdfDisturbHost() {
  const { rcUid, isRcAdmin, isVct } = useRcScope();
  const [searchParams] = useSearchParams();
  const mock = searchParams.get('mockUnsignedDisturb') === '1';
  const eligible = isRcAdmin || isVct || mock;
  const { count, ready, disturb } = useRcUnsignedPdfCount(eligible ? rcUid : null);
  const [open, setOpen] = useState(false);
  const effectiveCount = mock && count <= UNSIGNED_PDF_DISTURB_THRESHOLD ? 15 : count;
  const effectiveDisturb = mock || disturb;

  useEffect(() => {
    if (!eligible || !ready) return;
    if (!effectiveDisturb) return;
    if (mock) {
      clearUnsignedPdfDisturbShownThisLaunch();
      resetUnsignedCertificateWarningSession();
      setOpen(true);
      return;
    }
    if (hasUnsignedPdfDisturbShownThisLaunch()) return;
    setOpen(true);
  }, [eligible, ready, effectiveDisturb, mock]);

  const close = useCallback(() => {
    if (!mock) markUnsignedPdfDisturbShownThisLaunch();
    setOpen(false);
  }, [mock]);

  if (!open || !eligible) return null;

  return (
    <UnsignedPdfDisturbPopup
      count={effectiveCount}
      disturb={effectiveDisturb}
      mock={mock}
      audience={isVct && !isRcAdmin ? 'vct' : 'rc'}
      onClose={close}
    />
  );
}

type NewJobGateProps = {
  open: boolean;
  onContinue: () => void;
  onCancel: () => void;
};

/** Blocks new verification once per launch until RC/VCT acknowledges when backlog &gt; 10. */
export function RcUnsignedPdfNewJobGate({ open, onContinue, onCancel }: NewJobGateProps) {
  const { rcUid, isRcAdmin, isVct } = useRcScope();
  const eligible = isRcAdmin || isVct;
  const alreadyShown = hasUnsignedPdfDisturbShownThisLaunch();
  const { count, ready, disturb } = useRcUnsignedPdfCount(
    eligible && open && !alreadyShown ? rcUid : null,
  );

  useEffect(() => {
    if (!open) return;
    if (!eligible || alreadyShown || (ready && !disturb)) {
      onContinue();
    }
  }, [open, eligible, alreadyShown, ready, disturb, onContinue]);

  if (!open || !eligible || alreadyShown || !ready || !disturb) return null;

  return (
    <UnsignedPdfDisturbPopup
      count={count}
      disturb
      audience={isVct && !isRcAdmin ? 'vct' : 'rc'}
      onClose={() => {
        markUnsignedPdfDisturbShownThisLaunch();
        onContinue();
      }}
      onCancel={onCancel}
    />
  );
}

export { UnsignedPdfDisturbPopup };
