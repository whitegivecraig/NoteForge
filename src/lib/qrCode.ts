/**
 * v2.5.0 NF-037：零依赖二维码编码（byte 模式，纠错等级 M，版本 1–10）。
 * 仅用于局域网配对二维码展示（手机 / 平板扫一扫或复制配对信息），不写库、不参与同步。
 * 纯模块（不依赖 React / Tauri），qa/pure 可直接 import 校验。
 */

type VersionSpec = { ecPerBlock: number; blockDataLens: number[] };

const VERSION_SPECS: Record<number, VersionSpec> = {
  1: { ecPerBlock: 10, blockDataLens: [16] },
  2: { ecPerBlock: 16, blockDataLens: [28] },
  3: { ecPerBlock: 26, blockDataLens: [44] },
  4: { ecPerBlock: 18, blockDataLens: [32, 32] },
  5: { ecPerBlock: 24, blockDataLens: [43, 43] },
  6: { ecPerBlock: 16, blockDataLens: [27, 27, 27, 27] },
  7: { ecPerBlock: 18, blockDataLens: [31, 31, 31, 31] },
  8: { ecPerBlock: 22, blockDataLens: [38, 38, 39, 39] },
  9: { ecPerBlock: 22, blockDataLens: [36, 36, 36, 37, 37] },
  10: { ecPerBlock: 26, blockDataLens: [43, 43, 43, 43, 44] },
};

const ALIGNMENT_CENTERS: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};

const MAX_VERSION = 10;
const ECC_M_FORMAT_BITS = 0b00;

function utf8Bytes(text: string): number[] {
  const encoded = new TextEncoder().encode(text);
  return Array.from(encoded);
}

function dataCapacity(version: number): number {
  return VERSION_SPECS[version].blockDataLens.reduce((sum, len) => sum + len, 0);
}

/** 选择能容纳 UTF-8 文本的最小版本（1–10，纠错等级 M）。 */
export function chooseQrVersion(payload: string): number {
  const n = utf8Bytes(payload).length;
  for (let version = 1; version <= MAX_VERSION; version += 1) {
    const countBits = version >= 10 ? 16 : 8;
    const neededBits = 4 + countBits + 8 * n;
    if (neededBits <= dataCapacity(version) * 8) return version;
  }
  throw new Error(`qr payload too long: ${n} bytes`);
}

// --- GF(256) Reed-Solomon ---
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array<number>(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsEcCodewords(data: number[], ecCount: number): number[] {
  const gen = rsGeneratorPoly(ecCount);
  const buf = [...data, ...new Array<number>(ecCount).fill(0)];
  for (let i = 0; i < data.length; i += 1) {
    const coef = buf[i];
    if (coef === 0) continue;
    for (let j = 0; j < gen.length; j += 1) {
      buf[i + j] ^= gfMul(gen[j], coef);
    }
  }
  return buf.slice(data.length);
}

function buildCodewords(payload: string, version: number): number[] {
  const spec = VERSION_SPECS[version];
  const bytes = utf8Bytes(payload);
  const totalData = dataCapacity(version);
  const bits: number[] = [];
  const pushBits = (value: number, count: number) => {
    for (let i = count - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1);
  };
  pushBits(0b0100, 4); // byte mode
  pushBits(bytes.length, version >= 10 ? 16 : 8);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = totalData * 8;
  const terminator = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < terminator; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j += 1) byte = (byte << 1) | bits[i + j];
    codewords.push(byte);
  }
  let padToggle = 0;
  while (codewords.length < totalData) {
    codewords.push(padToggle === 0 ? 0xec : 0x11);
    padToggle ^= 1;
  }

  // split into blocks & compute EC
  const blocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let cursor = 0;
  for (const len of spec.blockDataLens) {
    const block = codewords.slice(cursor, cursor + len);
    cursor += len;
    blocks.push(block);
    ecBlocks.push(rsEcCodewords(block, spec.ecPerBlock));
  }
  const out: number[] = [];
  const maxLen = Math.max(...spec.blockDataLens);
  for (let i = 0; i < maxLen; i += 1) {
    for (const block of blocks) {
      if (i < block.length) out.push(block[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (const ec of ecBlocks) out.push(ec[i]);
  }
  return out;
}

function formatBits(mask: number): number {
  const data = (ECC_M_FORMAT_BITS << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function versionBits(version: number): number {
  let rem = version << 12;
  for (let i = 17; i >= 12; i -= 1) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

/** 生成二维码模块矩阵（true = 深色模块），行优先 modules[y][x]。 */
export function encodeQrMatrix(payload: string, mask = 0): boolean[][] {
  const version = chooseQrVersion(payload);
  const size = 17 + 4 * version;
  const modules: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const isFunction: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (x: number, y: number, dark: boolean, fn = true) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y][x] = dark;
    if (fn) isFunction[y][x] = true;
  };

  // finder patterns + separators
  const drawFinder = (left: number, top: number) => {
    for (let dy = -1; dy <= 7; dy += 1) {
      for (let dx = -1; dx <= 7; dx += 1) {
        const x = left + dx;
        const y = top + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const inside = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6;
        const dark =
          inside &&
          (dx === 0 || dx === 6 || dy === 0 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4));
        set(x, y, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(size - 7, 0);
  drawFinder(0, size - 7);

  // timing patterns
  for (let i = 0; i < size; i += 1) {
    if (!isFunction[6][i]) set(i, 6, i % 2 === 0);
    if (!isFunction[i][6]) set(6, i, i % 2 === 0);
  }

  // alignment patterns
  const centers = ALIGNMENT_CENTERS[version];
  for (let i = 0; i < centers.length; i += 1) {
    for (let j = 0; j < centers.length; j += 1) {
      const last = centers.length - 1;
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      const cx = centers[j];
      const cy = centers[i];
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const dark = Math.max(Math.abs(dx), Math.abs(dy)) !== 1;
          set(cx + dx, cy + dy, dark);
        }
      }
    }
  }

  // reserve format areas + dark module
  for (let i = 0; i <= 5; i += 1) set(8, i, false);
  set(8, 7, false);
  set(8, 8, false);
  set(7, 8, false);
  for (let i = 9; i < 15; i += 1) set(14 - i, 8, false);
  for (let i = 0; i < 8; i += 1) set(size - 1 - i, 8, false);
  for (let i = 8; i < 15; i += 1) set(8, size - 15 + i, false);
  set(8, size - 8, true);

  // version info (v7+)
  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i += 1) {
      const bit = ((bits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, bit);
      set(b, a, bit);
    }
  }

  // place data bits in zigzag
  const codewords = buildCodewords(payload, version);
  const bits: number[] = [];
  for (const cw of codewords) {
    for (let i = 7; i >= 0; i -= 1) bits.push((cw >>> i) & 1);
  }
  let bitIndex = 0;
  const nextBit = (): boolean => {
    if (bitIndex >= bits.length) return false;
    const value = bits[bitIndex] === 1;
    bitIndex += 1;
    return value;
  };
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v += 1) {
      const y = upward ? size - 1 - v : v;
      for (let dx = 0; dx < 2; dx += 1) {
        const x = right - dx;
        if (isFunction[y][x]) continue;
        set(x, y, nextBit(), false);
      }
    }
    upward = !upward;
  }

  // mask + format info
  const maskFn = (x: number, y: number): boolean => {
    switch (mask) {
      case 1:
        return y % 2 === 0;
      case 2:
        return x % 3 === 0;
      case 3:
        return (x + y) % 3 === 0;
      case 4:
        return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
      case 5:
        return ((x * y) % 2) + ((x * y) % 3) === 0;
      case 6:
        return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
      case 7:
        return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
      default:
        return (x + y) % 2 === 0;
    }
  };
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (!isFunction[y][x] && maskFn(x, y)) modules[y][x] = !modules[y][x];
    }
  }
  const fmt = formatBits(mask);
  for (let i = 0; i <= 5; i += 1) set(8, i, ((fmt >>> i) & 1) === 1);
  set(8, 7, ((fmt >>> 6) & 1) === 1);
  set(8, 8, ((fmt >>> 7) & 1) === 1);
  set(7, 8, ((fmt >>> 8) & 1) === 1);
  for (let i = 9; i < 15; i += 1) set(14 - i, 8, ((fmt >>> i) & 1) === 1);
  for (let i = 0; i < 8; i += 1) set(size - 1 - i, 8, ((fmt >>> i) & 1) === 1);
  for (let i = 8; i < 15; i += 1) set(8, size - 15 + i, ((fmt >>> i) & 1) === 1);
  set(8, size - 8, true);

  return modules;
}

/** 返回仅含深色模块的 SVG path（viewBox 0 0 size size，白底由容器提供）。 */
export function qrSvgPath(payload: string, mask = 0): { size: number; path: string } {
  const modules = encodeQrMatrix(payload, mask);
  const size = modules.length;
  const parts: string[] = [];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (modules[y][x]) parts.push(`M${x} ${y}h1v1h-1z`);
    }
  }
  return { size, path: parts.join("") };
}

/** 局域网配对二维码内容：紧凑、可人工辨认，含地址 host:port 与 6 位配对码。 */
export function buildLanQrPayload(url: string, pairingCode: string): string {
  const trimmedUrl = String(url ?? "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const code = String(pairingCode ?? "").trim();
  return `noteforge://lan?u=${encodeURIComponent(trimmedUrl)}&c=${encodeURIComponent(code)}`;
}
