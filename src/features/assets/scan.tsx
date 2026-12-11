"use client";

import { useEffect, useRef, useState } from "react";
import { QrCode } from "lucide-react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/ui/dialog";

type Detector = { detect(input: HTMLVideoElement): Promise<{ rawValue: string }[]> };
type CameraWindow = Window & { BarcodeDetector?: new (options: { formats: string[] }) => Detector };

export function ScanAsset() {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [active, setActive] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const media = useRef<MediaStream>(null);
  const timer = useRef<number>(0);
  const attempt = useRef(0);
  const router = useRouter();
  function stop() {
    window.clearTimeout(timer.current);
    media.current?.getTracks().forEach((track) => track.stop());
    media.current = null;
    attempt.current++;
  }
  useEffect(() => () => {
    window.clearTimeout(timer.current);
    media.current?.getTracks().forEach((track) => track.stop());
    attempt.current++;
  }, []);

  function search(value: string) {
    const text = value.trim();
    try {
      const url = new URL(text, window.location.origin);
      if (url.origin === window.location.origin && /^\/assets\/[0-9a-f-]{36}$/i.test(url.pathname)) {
        router.push(url.pathname);
        setOpen(false);
        stop();
        setActive(false);
        return;
      }
    } catch {}
    if (!text || /https?:\/\//i.test(text) || text.length > 160) { setMessage("Enter an asset tag, serial, or an AssetFlow label URL."); return; }
    router.push(`/assets?${new URLSearchParams({ q: text })}`);
    setOpen(false);
    stop();
    setActive(false);
  }

  async function start() {
    const BarcodeDetector = (window as CameraWindow).BarcodeDetector;
    if (!BarcodeDetector || !navigator.mediaDevices) { setMessage("Camera scanning is unavailable here. Enter the tag or serial below."); return; }
    const current = ++attempt.current;
    setActive(true);
    setMessage("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      if (current !== attempt.current || !video.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      media.current = stream;
      video.current.srcObject = stream;
      await video.current.play();
      const detector = new BarcodeDetector({ formats: ["qr_code"] });
      const tick = async () => {
        if (current !== attempt.current || !video.current) return;
        try {
          const [code] = await detector.detect(video.current);
          if (current !== attempt.current) return;
          if (code?.rawValue) { search(code.rawValue); stop(); setActive(false); return; }
        } catch {}
        timer.current = window.setTimeout(() => void tick(), 250);
      };
      void tick();
    } catch {
      if (current !== attempt.current) return;
      stop();
      setActive(false);
      setMessage("Camera access failed. Enter the tag or serial below.");
    }
  }
  return <Modal label="Scan an asset label" description="Use the camera or search by the text on the label." open={open}
    onOpenChange={(value) => { setOpen(value); if (!value) { stop(); setActive(false); setMessage(""); } }}
    trigger={<button type="button" className="button secondary"><QrCode size={17} aria-hidden="true" /> Scan label</button>}>
    <form className="form-stack" onSubmit={(event) => { event.preventDefault(); const data = new FormData(event.currentTarget); search(String(data.get("label") ?? "")); }}>
      <button type="button" className="button secondary" disabled={active} onClick={() => void start()}>Use camera</button>
      <video ref={video} playsInline muted className={active ? "scan-video" : "hidden"} aria-label="Camera preview" />
      <label>Asset tag, serial or label link<input name="label" required maxLength={160} /></label>
      {message && <p className="notice" role="status">{message}</p>}
      <button type="submit" className="button primary">Find asset</button>
    </form>
  </Modal>;
}
