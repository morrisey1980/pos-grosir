"use client";

// Scanner HID mengetik seperti keyboard: karakter masuk cepat lalu Enter.
// Hook ini memakai satu input yang difokuskan; buffer dibaca dari event ketikan
// untuk membedakan scan cepat dari pengetikan manual (§3.3 barcode lookup).

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";

export interface BarcodeScannerOptions {
  /** Dipanggil saat Enter ditekan pada field (kode barcode atau kata kunci). */
  onScan: (code: string) => void;
  enabled?: boolean;
  /** Jeda maksimal antar dua ketikan untuk masih dianggap satu scan (ms). */
  interKeyMs?: number;
  /** Panjang minimal barcode umum; dipakai penanda visual "memindai". */
  minLength?: number;
  autoFocus?: boolean;
}

export interface BarcodeScanner {
  inputRef: React.RefObject<HTMLInputElement | null>;
  value: string;
  scanning: boolean;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  focus: () => void;
  clear: () => void;
}

export function useBarcodeScanner({
  onScan,
  enabled = true,
  interKeyMs = 60,
  minLength = 6,
  autoFocus = true,
}: BarcodeScannerOptions): BarcodeScanner {
  const inputRef = useRef<HTMLInputElement>(null);
  const buffer = useRef({ text: "", lastAt: 0 });
  const onScanRef = useRef(onScan);
  const [value, setValue] = useState("");
  const [scanning, setScanning] = useState(false);

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  const focus = useCallback(() => {
    if (!enabled) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [enabled]);

  const clear = useCallback(() => {
    buffer.current = { text: "", lastAt: 0 };
    setValue("");
    setScanning(false);
  }, []);

  const onChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      // Memungkinkan paste & edit manual tetap bekerja.
      setValue(event.target.value);
    },
    []
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (!enabled) return;

      if (event.key === "Enter") {
        const code = (event.currentTarget.value || value || buffer.current.text).trim();
        if (!code) return;
        event.preventDefault();
        onScanRef.current(code);
        clear();
        // Scanner biasanya langsung dipakai untuk scan berikutnya.
        window.setTimeout(() => inputRef.current?.focus(), 0);
        return;
      }

      if (event.key === "Escape") {
        clear();
        return;
      }

      if (event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.key.length !== 1) {
        buffer.current = { text: "", lastAt: 0 };
        return;
      }

      const now = Date.now();
      const prev = buffer.current;
      const fast = prev.text.length > 0 && now - prev.lastAt <= interKeyMs;
      buffer.current = { text: fast ? prev.text + event.key : event.key, lastAt: now };
      if (fast || buffer.current.text.length >= minLength) setScanning(true);
    },
    [clear, enabled, interKeyMs, minLength, value]
  );

  useEffect(() => {
    if (autoFocus && enabled) inputRef.current?.focus();
  }, [autoFocus, enabled]);

  return { inputRef, value, scanning, onChange, onKeyDown, focus, clear };
}
