import { useEffect, useRef, useState } from 'react';
import FloatingDialog from './floating-dialog/FloatingDialog.jsx';

// Real only: the PingOne Recognize scanner for one held call, in a same-origin frame (face-approve.html) that carries its own CSP,
// so the scanner can reach only its CDN, Recognize and this lab. The frame posts the JWT to the lab's server itself; this page
// receives only the verdict ({ approved, field }), and only from its own frame on its own origin.
export default function FaceDialog({ isOpen, holdId, onClose, onVerdict }) {
  const frame = useRef(null);
  const [height, setHeight] = useState(420);
  useEffect(() => {
    if (!isOpen) return undefined;
    const onMessage = (e) => {
      if (e.origin !== window.location.origin || !frame.current || e.source !== frame.current.contentWindow) return;
      const d = e.data;
      if (d?.type === 'recognize-face-frame-size' && Number.isFinite(d.height)) setHeight(Math.min(900, Math.max(240, d.height)));
      if (d?.type === 'recognize-face-approval' && d.mode === 'auth') onVerdict?.({ approved: d.approved === true, field: typeof d.field === 'string' ? d.field : null });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [isOpen, onVerdict]);
  return (
    <FloatingDialog isOpen={isOpen} onClose={onClose} title="Approve with your face: PingOne Recognize" noBackdrop placement="right" defaultWidth={460} defaultHeight={null} storageKey="rcg-face" testId="face-dialog">
      <iframe ref={frame} title="PingOne Recognize face check" src={`face-approve.html?hold=${encodeURIComponent(holdId)}`} className="face-frame" style={{ height }} allow="camera" data-testid="face-frame" />
    </FloatingDialog>
  );
}
