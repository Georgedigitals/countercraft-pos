import { useEffect, useRef, useState } from 'react';
import { Camera } from 'lucide-react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { Button, Input, Modal, Toast } from './ui';

interface BarcodeDetectorLike {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorLike;
  }
}

export interface BarcodeScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (barcode: string) => void;
}

export function BarcodeScannerModal({ open, onClose, onDetected }: BarcodeScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState('');

  useEffect(() => {
    if (!open) return;

    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: number | undefined;
    let zxingControls: { stop: () => void } | null = null;

    async function startCamera() {
      setCameraError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          'Camera access is not available in this browser. Enter barcode manually below.',
        );
        return;
      }

      // 1. Prefer native BarcodeDetector when supported (Chrome/Android)
      if (window.BarcodeDetector) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'environment' },
            audio: false,
          });
          if (stopped) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            await videoRef.current.play();
          }

          const detector = new window.BarcodeDetector({
            formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'],
          });

          const poll = async () => {
            if (stopped || !videoRef.current) return;
            try {
              const results = await detector.detect(videoRef.current);
              const first = results[0]?.rawValue;
              if (first) {
                onDetected(first);
                onClose();
                return;
              }
            } catch {
              // Keep scanning on transient frame errors
            }
            timer = window.setTimeout(() => void poll(), 250);
          };
          void poll();
          return;
        } catch {
          // Fall through to ZXing fallback
        }
      }

      // 2. Cross-browser fallback via @zxing/browser (iOS Safari, Firefox, Desktop)
      try {
        const reader = new BrowserMultiFormatReader();
        if (!videoRef.current) return;
        zxingControls = await reader.decodeFromConstraints(
          { video: { facingMode: 'environment' } },
          videoRef.current,
          (result) => {
            if (stopped || !result) return;
            const text = result.getText();
            if (text) {
              stopped = true;
              zxingControls?.stop();
              onDetected(text);
              onClose();
            }
          },
        );
      } catch {
        setCameraError('Could not access camera. Check permissions or enter barcode manually.');
      }
    }

    void startCamera();

    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
      zxingControls?.stop();
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [open, onDetected, onClose]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Scan Barcode"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="accent"
            disabled={!manualCode.trim()}
            onClick={() => {
              onDetected(manualCode.trim());
              setManualCode('');
              onClose();
            }}
          >
            Use Barcode
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
        <div
          style={{
            position: 'relative',
            borderRadius: 'var(--radius-lg)',
            overflow: 'hidden',
            backgroundColor: 'var(--color-ink)',
            minHeight: '12rem',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <video
            ref={videoRef}
            playsInline
            muted
            style={{ width: '100%', maxHeight: '16rem', objectFit: 'cover', display: 'block' }}
          />
          {cameraError && (
            <div style={{ position: 'absolute', color: '#fff', padding: 'var(--space-3)' }}>
              <Camera size={28} aria-hidden="true" />
            </div>
          )}
        </div>

        {cameraError && (
          <Toast tone="warning" title="Camera scanner note" description={cameraError} />
        )}

        <Input
          label="Manual or Hardware-Scanned Barcode"
          value={manualCode}
          onChange={(e) => setManualCode(e.target.value)}
          placeholder="e.g. 5010001000011"
          tabular
        />
      </div>
    </Modal>
  );
}
