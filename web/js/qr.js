/* LancarQr: QR code encoder with no dependencies. Byte mode (UTF-8), error correction level M,
   versions 1 to 10, all 8 masks tried. Loads in the browser (window) and in node (globalThis). */
(function (root) {
  "use strict";

  var MAX_VERSION = 10;
  // Level M, byte mode: [total codewords, data codewords, ec codewords per block, block sizes]
  var VERSIONS = {
    1: { total: 26, data: 16, ec: 10, blocks: [26] },
    2: { total: 44, data: 28, ec: 16, blocks: [44] },
    3: { total: 70, data: 44, ec: 26, blocks: [70] },
    4: { total: 100, data: 64, ec: 18, blocks: [50, 50] },
    5: { total: 134, data: 86, ec: 24, blocks: [67, 67] },
    6: { total: 172, data: 108, ec: 16, blocks: [43, 43, 43, 43] },
    7: { total: 196, data: 124, ec: 18, blocks: [49, 49, 49, 49] },
    8: { total: 242, data: 154, ec: 22, blocks: [60, 60, 61, 61] },
    9: { total: 292, data: 182, ec: 22, blocks: [58, 58, 58, 59, 59] },
    10: { total: 346, data: 216, ec: 26, blocks: [69, 69, 69, 69, 70] }
  };
  var ALIGNMENT = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };
  var ECL_M_BITS = 0; // format bits for level M

  // ---------- GF(256) with the QR primitive polynomial 0x11D ----------
  var EXP = new Array(512), LOG = new Array(256);
  (function () {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      EXP[i] = x; LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11D;
    }
    for (var j = 255; j < 512; j++) EXP[j] = EXP[j - 255];
  })();

  function gfMul(a, b) { return (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]]; }

  // Generator polynomial for the given number of error-correction codewords, highest degree first.
  function rsGenerator(ecLen) {
    var poly = [1]; // lowest degree first
    for (var i = 0; i < ecLen; i++) {
      var next = new Array(poly.length + 1);
      for (var j = 0; j < poly.length; j++) {
        next[j] ^= gfMul(poly[j], EXP[i]);
        next[j + 1] ^= poly[j];
      }
      poly = next;
    }
    return poly.reverse();
  }

  function rsRemainder(data, ecLen) {
    var gen = rsGenerator(ecLen), res = data.slice();
    for (var i = 0; i < ecLen; i++) res.push(0);
    for (var k = 0; k < data.length; k++) {
      var factor = res[k];
      if (factor === 0) continue;
      for (var j = 1; j < gen.length; j++) res[k + j] ^= gfMul(gen[j], factor);
    }
    return res.slice(data.length);
  }

  // ---------- bit buffer ----------
  function BitBuffer() { this.bits = []; }
  BitBuffer.prototype.append = function (value, length) {
    for (var i = length - 1; i >= 0; i--) this.bits.push((value >>> i) & 1);
  };

  function utf8(text) {
    if (typeof TextEncoder !== "undefined") return Array.from(new TextEncoder().encode(text));
    var out = [];
    for (var i = 0; i < text.length; i++) {
      var c = text.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 63));
      else if (c >= 0xD800 && c < 0xDC00 && i + 1 < text.length) {
        var c2 = text.charCodeAt(++i), cp = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00);
        out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
      } else out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }

  // ---------- matrix building blocks ----------
  function maskBit(mask, x, y) {
    switch (mask) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
      case 5: return (x * y) % 2 + (x * y) % 3 === 0;
      case 6: return ((x * y) % 2 + (x * y) % 3) % 2 === 0;
      default: return ((x + y) % 2 + (x * y) % 3) % 2 === 0;
    }
  }

  function formatBits(mask) {
    var data = (ECL_M_BITS << 3) | mask, rem = data;
    for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return ((data << 10) | rem) ^ 0x5412;
  }

  function versionBits(version) {
    var rem = version;
    for (var i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
    return (version << 12) | rem;
  }

  // Function modules are drawn once and never masked or overwritten.
  function functionMatrix(version, size) {
    var grid = [], isFunction = [];
    for (var r = 0; r < size; r++) { grid.push(new Array(size).fill(false)); isFunction.push(new Array(size).fill(false)); }
    function set(x, y, dark) { grid[y][x] = dark; isFunction[y][x] = true; }

    function finder(cx, cy) {
      for (var dy = -1; dy <= 7; dy++) {
        for (var dx = -1; dx <= 7; dx++) {
          var x = cx + dx, y = cy + dy;
          if (x < 0 || y < 0 || x >= size || y >= size) continue;
          var ring = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
          // Outer border and the 3x3 centre are dark; the ring between them is light.
          set(x, y, dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6 && ring !== 2);
        }
      }
    }
    finder(0, 0); finder(size - 7, 0); finder(0, size - 7);

    // Timing patterns
    for (var t = 8; t < size - 8; t++) { set(t, 6, t % 2 === 0); set(6, t, t % 2 === 0); }

    // Alignment patterns (skip the three finder corners)
    var pos = ALIGNMENT[version];
    for (var a = 0; a < pos.length; a++) {
      for (var b = 0; b < pos.length; b++) {
        var ax = pos[b], ay = pos[a];
        if ((ax <= 8 && ay <= 8) || (ax >= size - 9 && ay <= 8) || (ax <= 8 && ay >= size - 9)) continue;
        for (var dy2 = -2; dy2 <= 2; dy2++) {
          for (var dx2 = -2; dx2 <= 2; dx2++) {
            var ring2 = Math.max(Math.abs(dx2), Math.abs(dy2));
            set(ax + dx2, ay + dy2, ring2 !== 1);
          }
        }
      }
    }

    // Reserve the format areas (values written later)
    for (var f = 0; f < 9; f++) {
      if (f !== 6) { set(8, f, false); set(f, 8, false); }
      if (f !== 8) { set(8, size - 1 - f, false); set(size - 1 - f, 8, false); }
    }
    set(8, size - 8, true); // the dark module

    // Version information, versions 7 and up
    if (version >= 7) {
      var vb = versionBits(version);
      for (var i = 0; i < 18; i++) {
        var bit = ((vb >>> i) & 1) === 1, vx = size - 11 + (i % 3), vy = Math.floor(i / 3);
        set(vx, vy, bit); set(vy, vx, bit);
      }
    }
    return { grid: grid, isFunction: isFunction };
  }

  function drawFormat(grid, size, mask) {
    var bits = formatBits(mask);
    function set(x, y, bit) { grid[y][x] = ((bits >>> bit) & 1) === 1; }
    for (var i = 0; i <= 5; i++) set(8, i, i);
    set(8, 7, 6); set(8, 8, 7); set(7, 8, 8);
    for (var j = 9; j < 15; j++) set(14 - j, 8, j);
    for (var k = 0; k < 8; k++) set(size - 1 - k, 8, k);
    for (var l = 8; l < 15; l++) set(8, size - 15 + l, l);
    grid[size - 8][8] = true;
  }

  function drawData(grid, isFunction, size, codewords) {
    var total = codewords.length * 8, i = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) {
        for (var j = 0; j < 2; j++) {
          var x = right - j;
          var y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
          if (isFunction[y][x] || i >= total) continue;
          grid[y][x] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
          i++;
        }
      }
    }
  }

  function applyMask(grid, isFunction, size, mask) {
    for (var y = 0; y < size; y++) {
      for (var x = 0; x < size; x++) {
        if (!isFunction[y][x] && maskBit(mask, x, y)) grid[y][x] = !grid[y][x];
      }
    }
  }

  function penalty(grid, size) {
    var score = 0, dark = 0;
    function line(get, n) {
      var runColour = false, runLen = 0, bits = [];
      for (var i = 0; i < n; i++) {
        var v = get(i);
        bits.push(v ? 1 : 0);
        if (v === runColour) { runLen++; } else { if (runLen >= 5) score += 3 + (runLen - 5); runColour = v; runLen = 1; }
      }
      if (runLen >= 5) score += 3 + (runLen - 5);
      for (var w = 0; w + 11 <= n; w++) {
        var s = bits.slice(w, w + 11).join("");
        if (s === "10111010000" || s === "00001011101") score += 40;
      }
    }
    for (var y = 0; y < size; y++) {
      line(function (x) { return grid[y][x]; }, size);
      for (var x = 0; x < size; x++) if (grid[y][x]) dark++;
    }
    for (var c = 0; c < size; c++) line(function (yy) { return grid[yy][c]; }, size);
    for (var r = 0; r < size - 1; r++) {
      for (var k = 0; k < size - 1; k++) {
        var v0 = grid[r][k];
        if (v0 === grid[r][k + 1] && v0 === grid[r + 1][k] && v0 === grid[r + 1][k + 1]) score += 3;
      }
    }
    var percent = dark * 100 / (size * size);
    score += 10 * Math.floor(Math.abs(percent - 50) / 5);
    return score;
  }

  // ---------- encoding ----------
  function encodeCodewords(bytes, version) {
    var v = VERSIONS[version];
    var buf = new BitBuffer();
    buf.append(0x4, 4); // byte mode
    buf.append(bytes.length, version < 10 ? 8 : 16);
    for (var i = 0; i < bytes.length; i++) buf.append(bytes[i], 8);
    var capacityBits = v.data * 8;
    buf.append(0, Math.min(4, capacityBits - buf.bits.length)); // terminator
    buf.append(0, (8 - (buf.bits.length % 8)) % 8);
    var data = [];
    for (var b = 0; b < buf.bits.length; b += 8) {
      var byte = 0;
      for (var j = 0; j < 8; j++) byte = (byte << 1) | buf.bits[b + j];
      data.push(byte);
    }
    var pad = 0xEC;
    while (data.length < v.data) { data.push(pad); pad = pad === 0xEC ? 0x11 : 0xEC; }

    // Split into blocks, error correction per block, then interleave
    var blocks = [], ecBlocks = [], offset = 0;
    for (var s = 0; s < v.blocks.length; s++) {
      var len = v.blocks[s] - v.ec;
      var block = data.slice(offset, offset + len);
      offset += len;
      blocks.push(block);
      ecBlocks.push(rsRemainder(block, v.ec));
    }
    var out = [], maxData = Math.max.apply(null, blocks.map(function (bl) { return bl.length; }));
    for (var d = 0; d < maxData; d++) for (var bi = 0; bi < blocks.length; bi++) if (d < blocks[bi].length) out.push(blocks[bi][d]);
    for (var e = 0; e < v.ec; e++) for (var bj = 0; bj < ecBlocks.length; bj++) out.push(ecBlocks[bj][e]);
    return out;
  }

  function encode(text) {
    var bytes = utf8(String(text)), version = 0;
    for (var v = 1; v <= MAX_VERSION; v++) {
      var countBits = v < 10 ? 8 : 16;
      if (bytes.length <= Math.floor((VERSIONS[v].data * 8 - 4 - countBits) / 8)) { version = v; break; }
    }
    if (!version) throw new Error("Text too long for a QR code: " + bytes.length + " bytes, maximum " + byteCapacity(MAX_VERSION) + "." + "");
    var size = 17 + 4 * version;
    var fn = functionMatrix(version, size);
    var codewords = encodeCodewords(bytes, version);

    var base = fn.grid.map(function (row) { return row.slice(); });
    drawData(base, fn.isFunction, size, codewords);

    var best = null;
    for (var mask = 0; mask < 8; mask++) {
      var grid = base.map(function (row2) { return row2.slice(); });
      applyMask(grid, fn.isFunction, size, mask);
      drawFormat(grid, size, mask);
      var score = penalty(grid, size);
      if (!best || score < best.score) best = { mask: mask, score: score, grid: grid };
    }
    return { size: size, version: version, mask: best.mask, modules: best.grid, codewords: codewords };
  }

  function byteCapacity(version) {
    var countBits = version < 10 ? 8 : 16;
    return Math.floor((VERSIONS[version].data * 8 - 4 - countBits) / 8);
  }

  function toSvg(text, options) {
    options = options || {};
    var scale = options.scale == null ? 4 : options.scale;
    var margin = options.margin == null ? 4 : options.margin;
    var dark = options.dark || "#111", light = options.light || "#fff";
    var q = encode(text), size = q.size, full = size + 2 * margin, d = [];
    for (var y = 0; y < size; y++) {
      for (var x = 0; x < size; x++) {
        if (!q.modules[y][x]) continue;
        var run = 1;
        while (x + run < size && q.modules[y][x + run]) run++;
        d.push("M" + (x + margin) + " " + (y + margin) + "h" + run + "v1h-" + run + "z");
        x += run - 1;
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + (full * scale) + '" height="' + (full * scale) + '" viewBox="0 0 ' + full + " " + full + '" shape-rendering="crispEdges">' +
      '<rect width="' + full + '" height="' + full + '" fill="' + light + '"/>' +
      '<path fill="' + dark + '" d="' + d.join("") + '"/></svg>';
  }

  var api = { encode: encode, toSvg: toSvg, MAX_BYTES: byteCapacity(MAX_VERSION) };
  root.LancarQr = api;
})(typeof window !== "undefined" ? window : globalThis);
