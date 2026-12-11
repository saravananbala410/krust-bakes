"use client";

import qrcode from "qrcode-generator";

/*
 * Pictures on receipts: the Krust logo at the top and the website QR code at the bottom.
 * For the browser print window they are images; for direct printing (USB / Bluetooth through RawBT)
 * they become 1-bit raster bitmaps sent with the ESC/POS "GS v 0" command, which practically every
 * thermal receipt printer understands.
 */

export type Raster = { widthBytes: number; height: number; data: Uint8Array };

function qr(text: string) {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  return code;
}

/** QR code as an image (GIF data URL) for the HTML receipt. */
export function qrDataUrl(text: string, cellSize = 4) {
  return qr(text).createDataURL(cellSize, 2);
}

/** QR code as a printer bitmap: `dot` printer dots per QR module, with a 2-module quiet zone. */
export function rasterFromQr(text: string, dot: number): Raster {
  const code = qr(text);
  const modules = code.getModuleCount() + 4;
  const size = modules * dot;
  const widthBytes = Math.ceil(size / 8);
  const data = new Uint8Array(widthBytes * size);
  for (let y = 0; y < size; y++) {
    const r = Math.floor(y / dot) - 2;
    for (let x = 0; x < size; x++) {
      const c = Math.floor(x / dot) - 2;
      if (r >= 0 && c >= 0 && r < modules - 4 && c < modules - 4 && code.isDark(r, c)) data[y * widthBytes + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return { widthBytes, height: size, data };
}

const imageCache = new Map<string, Promise<Raster | null>>();
/**
 * Loads an image (the logo) and turns it into a printer bitmap `widthDots` wide: transparent and light
 * pixels print white, dark and coloured ones black. Returns null if the image can't be loaded.
 */
export function rasterFromImage(url: string, widthDots: number): Promise<Raster | null> {
  const key = `${url}|${widthDots}`;
  if (!imageCache.has(key)) {
    imageCache.set(key, new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          const w = widthDots - (widthDots % 8);
          const h = Math.max(1, Math.round((img.naturalHeight / img.naturalWidth) * w));
          const canvas = document.createElement("canvas");
          canvas.width = w; canvas.height = h;
          const ctx = canvas.getContext("2d")!;
          ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const px = ctx.getImageData(0, 0, w, h).data;
          const widthBytes = w / 8;
          const data = new Uint8Array(widthBytes * h);
          for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
            if (lum < 170) data[y * widthBytes + (x >> 3)] |= 0x80 >> (x & 7);
          }
          resolve({ widthBytes, height: h, data });
        } catch { resolve(null); }
      };
      img.onerror = () => resolve(null);
      img.src = url;
    }));
  }
  return imageCache.get(key)!.then((r) => { if (!r) imageCache.delete(key); return r; });
}

/** ESC/POS bytes that print a bitmap (centred by the caller's alignment), in bands printers accept. */
export function rasterToEscPos(r: Raster): number[] {
  const out: number[] = [];
  const band = 128;
  for (let y0 = 0; y0 < r.height; y0 += band) {
    const rows = Math.min(band, r.height - y0);
    out.push(0x1d, 0x76, 0x30, 0x00, r.widthBytes & 0xff, r.widthBytes >> 8, rows & 0xff, rows >> 8);
    for (let i = y0 * r.widthBytes; i < (y0 + rows) * r.widthBytes; i++) out.push(r.data[i]);
  }
  return out;
}
