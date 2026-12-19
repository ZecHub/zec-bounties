"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/workspace/components/ui/dialog";
import { Button } from "@/workspace/components/ui/button";
import { Alert, AlertDescription } from "@/workspace/components/ui/alert";
import { ImageUp, Loader2, QrCode, ScanLine, XCircle } from "lucide-react";
import { extractZcashAddressFromQr } from "@/workspace/lib/address-utils";

interface QrAddressScannerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onScan: (address: string) => void;
}

type ScanStatus = "starting" | "scanning" | "decoding" | "error";

type FrameVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (
    callback: (now: number, metadata: unknown) => void,
  ) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

interface DetectedBarcode {
  rawValue: string;
  format?: string;
}

interface QrDetector {
  detect: (source: ImageBitmapSource) => Promise<DetectedBarcode[]>;
}

type BarcodeDetectorCtor = new (options?: {
  formats?: string[];
}) => QrDetector;

type BarcodeDetectorGlobal = BarcodeDetectorCtor & {
  getSupportedFormats?: () => Promise<string[]>;
};

// Longest edge of the frame handed to the decoder. A 4K frame is ~8x the work
// for no accuracy gain; a native decoder prefers ~640-800px.
const MAX_DECODE_EDGE = 800;
// Minimum gap between decode attempts (≈14 fps). Frames are dropped while a
// decode is in flight.
const MIN_DECODE_INTERVAL_MS = 70;
// QR payloads are ≤ ~3 KB; anything far beyond that is not a wallet address.
const MAX_PAYLOAD_LENGTH = 2048;

/**
 * Resolve the fastest available QR decoder:
 *   native BarcodeDetector (ML Kit / AVFoundation / Vision)  →  zero download
 *   barcode-detector ponyfill (ZXing-C++ WASM, served locally) → universal
 *
 * The WASM binary is served from /wasm (see scripts/copy-zxing-wasm.mjs) so we
 * never fetch a decoder from a third-party CDN at scan time.
 */
async function createQrDetector(): Promise<QrDetector> {
  if (typeof window !== "undefined") {
    const native = (window as unknown as { BarcodeDetector?: BarcodeDetectorGlobal })
      .BarcodeDetector;
    if (native) {
      try {
        const supported = native.getSupportedFormats
          ? await native.getSupportedFormats()
          : ["qr_code"];
        if (supported.includes("qr_code")) {
          return new native({ formats: ["qr_code"] });
        }
      } catch {
        // Native detector misbehaved; fall through to the WASM polyfill.
      }
    }
  }

  const mod = await import("barcode-detector/ponyfill");
  await mod.prepareZXingModule({
    overrides: {
      locateFile: (path: string) =>
        `/wasm/${path.split("/").pop() ?? "zxing_reader.wasm"}`,
    },
  });
  return new mod.BarcodeDetector({ formats: ["qr_code"] }) as unknown as QrDetector;
}

export function QrAddressScanner({
  open,
  onOpenChange,
  onScan,
}: QrAddressScannerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const frameRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const detectorRef = useRef<QrDetector | null>(null);
  const doneRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [status, setStatus] = useState<ScanStatus>("starting");
  const [error, setError] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const video = videoRef.current as FrameVideo | null;
    if (frameRef.current != null && video?.cancelVideoFrameCallback) {
      video.cancelVideoFrameCallback(frameRef.current);
      frameRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const finish = useCallback(
    (raw: string): boolean => {
      if (doneRef.current) return false;
      if (!raw || raw.length > MAX_PAYLOAD_LENGTH) return false;
      const address = extractZcashAddressFromQr(raw);
      if (!address) return false;
      doneRef.current = true;
      stopCamera();
      onScan(address);
      onOpenChange(false);
      return true;
    },
    [onScan, onOpenChange, stopCamera],
  );

  // Start / stop the camera whenever the dialog opens or closes.
  useEffect(() => {
    if (!open) {
      stopCamera();
      return;
    }

    doneRef.current = false;
    setError(null);
    setStatus("starting");

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setStatus("error");
      setError(
        "Camera access isn't available in this browser. Upload a QR image instead.",
      );
      return;
    }
    if (!window.isSecureContext) {
      setStatus("error");
      setError(
        "Camera scanning requires a secure (HTTPS) connection. Upload a QR image instead.",
      );
      return;
    }

    let cancelled = false;

    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;

        const video = videoRef.current as FrameVideo | null;
        const canvas = canvasRef.current;
        if (!video || !canvas) return;

        video.srcObject = stream;
        await video.play().catch(() => {});

        const detector = await createQrDetector();
        if (cancelled || doneRef.current) return;
        detectorRef.current = detector;
        setStatus("scanning");

        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        let lastDecode = 0;
        let busy = false;

        const schedule = () => {
          if (cancelled || doneRef.current) return;
          const v = videoRef.current as FrameVideo | null;
          if (!v) return;
          if (typeof v.requestVideoFrameCallback === "function") {
            frameRef.current = v.requestVideoFrameCallback(() => void tick());
          } else {
            rafRef.current = requestAnimationFrame(() => void tick());
          }
        };

        const tick = async () => {
          if (cancelled || doneRef.current) return;
          const v = videoRef.current;
          const now = performance.now();

          if (
            !busy &&
            v &&
            v.readyState >= 2 &&
            v.videoWidth > 0 &&
            now - lastDecode >= MIN_DECODE_INTERVAL_MS
          ) {
            busy = true;
            lastDecode = now;
            let source: ImageBitmapSource | null = null;
            let bitmap: ImageBitmap | null = null;
            try {
              const longEdge = Math.max(v.videoWidth, v.videoHeight);
              const scale = Math.min(1, MAX_DECODE_EDGE / longEdge);
              const width = Math.max(1, Math.round(v.videoWidth * scale));
              const height = Math.max(1, Math.round(v.videoHeight * scale));

              if (typeof createImageBitmap === "function") {
                try {
                  bitmap = await createImageBitmap(v, {
                    resizeWidth: width,
                    resizeHeight: height,
                    resizeQuality: "low",
                  });
                  source = bitmap;
                } catch {
                  bitmap = null;
                }
              }
              if (!source && ctx) {
                canvas.width = width;
                canvas.height = height;
                ctx.drawImage(v, 0, 0, width, height);
                source = canvas;
              }

              if (source) {
                const results = await detector.detect(source);
                const raw = results.find((r) => r.rawValue)?.rawValue;
                if (raw && finish(raw)) return;
              }
            } catch {
              // Transient decode failure; keep scanning.
            } finally {
              bitmap?.close();
              busy = false;
            }
          }

          schedule();
        };

        schedule();
      } catch (err) {
        if (cancelled) return;
        const name = (err as { name?: string })?.name;
        setStatus("error");
        if (name === "NotAllowedError" || name === "SecurityError") {
          setError(
            "Camera permission was denied. Allow camera access or upload a QR image instead.",
          );
        } else if (name === "NotFoundError" || name === "OverconstrainedError") {
          setError("No camera was found on this device. Upload a QR image instead.");
        } else if (name === "NotReadableError") {
          setError(
            "The camera is in use by another app. Close it or upload a QR image instead.",
          );
        } else {
          setError("Couldn't start the camera. Upload a QR image instead.");
        }
      }
    })();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, finish, stopCamera]);

  const decodeImageFile = async (file: File) => {
    setStatus("decoding");
    setError(null);
    try {
      // The detector accepts a Blob directly (native ImageBitmapSource or the
      // ZXing ponyfill), so no canvas round-trip is needed for still images.
      const detector = detectorRef.current ?? (await createQrDetector());
      detectorRef.current = detector;
      const results = await detector.detect(file);
      const raw = results.find((r) => r.rawValue)?.rawValue;
      if (!raw) {
        setStatus("error");
        setError("No QR code was found in that image. Try a clearer image.");
        return;
      }
      if (!finish(raw)) {
        setStatus("error");
        setError("That QR code doesn't contain a Zcash address.");
      }
    } catch {
      setStatus("error");
      setError("Couldn't read that image. Try another image.");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <QrCode className="h-4 w-4" />
            Scan wallet QR
          </DialogTitle>
          <DialogDescription>
            Point your camera at a wallet&apos;s receive QR code, or upload a QR
            image. Only the address is read — never a seed phrase.
          </DialogDescription>
        </DialogHeader>

        <div className="relative overflow-hidden rounded-lg border bg-black">
          <video
            ref={videoRef}
            className="h-56 w-full object-cover"
            muted
            playsInline
          />
          <canvas ref={canvasRef} className="hidden" />

          {status === "scanning" && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="h-40 w-40 rounded-xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
              <ScanLine className="absolute h-10 w-10 animate-pulse text-white/90" />
            </div>
          )}

          {(status === "starting" || status === "decoding") && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/60 text-white">
              <Loader2 className="h-6 w-6 animate-spin" />
              <span className="text-xs">
                {status === "starting" ? "Starting camera…" : "Reading image…"}
              </span>
            </div>
          )}

          {status === "error" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/70 px-6 text-center text-white">
              <XCircle className="h-6 w-6" />
              <span className="text-xs">Camera unavailable</span>
            </div>
          )}
        </div>

        {error && (
          <Alert variant="destructive" className="py-2">
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void decodeImageFile(file);
            e.target.value = "";
          }}
        />

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={() => fileInputRef.current?.click()}
          >
            <ImageUp className="mr-2 h-4 w-4" />
            Upload QR image
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="w-full"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
