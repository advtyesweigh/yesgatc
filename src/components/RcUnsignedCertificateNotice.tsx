import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, X } from 'lucide-react';
import {
  playUnsignedCertificateWarningOnce,
  resetUnsignedCertificateWarningSession,
} from '../lib/playUnsignedCertificateWarningSound';
import { UNSIGNED_PDF_DISTURB_THRESHOLD } from '../lib/rcUnsignedPdfPending';

const POPUP_SESSION_KEY = 'yesgatc-unsigned-pdf-warn-popup';

type RcUnsignedCertificateNoticeProps = {
  count: number;
  /** Compact spacing for verification list page. */
  compact?: boolean;
  /** Force popup + sound even when count is 0 (preview / mock). */
  mock?: boolean;
};

function qtyLabelFor(count: number): string {
  if (count <= 0) return 'certificates';
  return count === 1 ? '1 certificate' : `${count.toLocaleString('en-IN')} certificates`;
}

export function RcUnsignedCertificateNotice({
  count,
  compact = false,
  mock = false,
}: RcUnsignedCertificateNoticeProps) {
  const show = mock || count > 0;
  const displayCount = mock && count <= 0 ? 12 : count;
  const qtyLabel = qtyLabelFor(displayCount);

  const [popupOpen, setPopupOpen] = useState(false);

  // Soft banner popup once; layout host handles >10 disturb once per launch.
  useEffect(() => {
    if (!show) return;
    if (typeof window === 'undefined') return;
    if (mock) {
      resetUnsignedCertificateWarningSession();
      setPopupOpen(true);
      playUnsignedCertificateWarningOnce();
      return;
    }
    if (count <= UNSIGNED_PDF_DISTURB_THRESHOLD) {
      // Soft: one popup per session when any pending.
      if (sessionStorage.getItem(POPUP_SESSION_KEY) === '1') {
        playUnsignedCertificateWarningOnce();
        return;
      }
      setPopupOpen(true);
      playUnsignedCertificateWarningOnce();
      return;
    }
    // Heavy backlog: layout disturb host owns popups — skip soft session popup here.
    playUnsignedCertificateWarningOnce();
  }, [mock, show, count]);

  const dismissPopup = () => {
    setPopupOpen(false);
    if (!mock) sessionStorage.setItem(POPUP_SESSION_KEY, '1');
  };

  if (!show) return null;

  const banner = (
    <div
      className={`rc-vehicle-required-notice rc-unsigned-cert-notice${compact ? ' rc-unsigned-cert-notice--compact' : ''}`}
      role="alert"
    >
      <p className="rc-vehicle-required-notice__title">
        Signed certificate PDF pending — {qtyLabel}
      </p>
      <p className="rc-vehicle-required-notice__text mb-0">
        Your centre has {qtyLabel} marked <strong>No signed PDF</strong>. Certificate Worker
        stamps the officer signature, then the certificate waits for the central digital sign
        before eMAAP upload.
      </p>
    </div>
  );

  const popup = popupOpen
    ? createPortal(
        <div
          className="rc-unsigned-cert-popup-overlay"
          role="presentation"
          onClick={dismissPopup}
        >
          <div
            className="rc-unsigned-cert-popup"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="rc-unsigned-cert-popup-title"
            onClick={event => event.stopPropagation()}
          >
            <button
              type="button"
              className="rc-unsigned-cert-popup__close"
              onClick={dismissPopup}
              aria-label="Dismiss"
            >
              <X size={18} />
            </button>
            <span className="rc-unsigned-cert-popup__icon" aria-hidden>
              <AlertTriangle size={28} strokeWidth={2.2} />
            </span>
            <h2 id="rc-unsigned-cert-popup-title" className="rc-unsigned-cert-popup__title">
              Action required: signed PDF pending
            </h2>
            <p className="rc-unsigned-cert-popup__qty">{qtyLabel}</p>
            <p className="rc-unsigned-cert-popup__text">
              Certificates under your centre still show <strong>No signed PDF</strong>.
              Certificate Worker stamps the officer signature, then the file waits for the central
              digital sign. Manual file upload is off.
            </p>
            {mock ? (
              <p className="rc-unsigned-cert-popup__mock">Mock preview — sample count</p>
            ) : null}
            <div className="rc-unsigned-cert-popup__actions">
              <button type="button" className="btn btn-secondary" onClick={dismissPopup}>
                Dismiss
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      {banner}
      {popup}
    </>
  );
}
