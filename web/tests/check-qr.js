/* Node checks for web/js/qr.js. Run: node web/tests/check-qr.js */
"use strict";
var path = require("path"), fs = require("fs");
require("../js/qr.js");
var Qr = globalThis.LancarQr;

var failures = 0, checks = 0;
function check(name, ok, detail) {
  checks++;
  if (!ok) failures++;
  console.log((ok ? "ok   " : "FAIL ") + name + (ok || detail === undefined ? "" : "  -> " + detail));
}

// Independent GF(256) arithmetic for the Reed-Solomon and BCH checks.
var EXP = new Array(512), LOG = new Array(256);
(function () { var x = 1; for (var i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11D; } for (var j = 255; j < 512; j++) EXP[j] = EXP[j - 255]; })();
function mul(a, b) { return (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]]; }

var BLOCKS = { 1: [26], 2: [44], 3: [70], 4: [50, 50], 5: [67, 67], 6: [43, 43, 43, 43], 7: [49, 49, 49, 49], 8: [60, 60, 61, 61], 9: [58, 58, 58, 59, 59], 10: [69, 69, 69, 69, 70] };
var EC = { 1: 10, 2: 16, 3: 26, 4: 18, 5: 24, 6: 16, 7: 18, 8: 22, 9: 22, 10: 26 };

function readFormat(m) {
  var s = m.size;
  var a = [m.modules[0][8], m.modules[1][8], m.modules[2][8], m.modules[3][8], m.modules[4][8], m.modules[5][8], m.modules[7][8], m.modules[8][8], m.modules[8][7],
    m.modules[8][5], m.modules[8][4], m.modules[8][3], m.modules[8][2], m.modules[8][1], m.modules[8][0]];
  var b = [m.modules[8][s - 1], m.modules[8][s - 2], m.modules[8][s - 3], m.modules[8][s - 4], m.modules[8][s - 5], m.modules[8][s - 6], m.modules[8][s - 7], m.modules[8][s - 8],
    m.modules[s - 7][8], m.modules[s - 6][8], m.modules[s - 5][8], m.modules[s - 4][8], m.modules[s - 3][8], m.modules[s - 2][8], m.modules[s - 1][8]];
  function toInt(bits) { var v = 0; bits.forEach(function (d, i) { if (d) v |= 1 << i; }); return v; }
  function decode(v) {
    var f = v ^ 0x5412, data = f >> 10, rem = f & 0x3FF, r = data << 10;
    for (var i = 14; i >= 10; i--) if ((r >> i) & 1) r ^= 0x537 << (i - 10);
    return { valid: r === rem, level: data >> 3, mask: data & 7 };
  }
  return { first: decode(toInt(a)), second: decode(toInt(b)), same: toInt(a) === toInt(b) };
}

function inFinder(r, c, s) { return (r < 8 && c < 8) || (r < 8 && c >= s - 8) || (r >= s - 8 && c < 8); }

// Read the data bits back out of the matrix the way a scanner does.
var ALIGN = { 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };
function inAlignment(y, x, version, s) {
  var pos = ALIGN[version] || [];
  for (var a = 0; a < pos.length; a++) for (var b = 0; b < pos.length; b++) {
    var r = pos[a], c = pos[b];
    if ((c <= 8 && r <= 8) || (c >= s - 9 && r <= 8) || (c <= 8 && r >= s - 9)) continue; // shares a corner with a finder
    if (Math.abs(y - r) <= 2 && Math.abs(x - c) <= 2) return true;
  }
  return false;
}

function readDataBits(q) {
  var s = q.size, bits = [], mask = q.mask;
  for (var right = s - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (var vert = 0; vert < s; vert++) {
      for (var j = 0; j < 2; j++) {
        var x = right - j, y = (Math.floor((right + 1) / 2) % 2 === 0) ? s - 1 - vert : vert;
        if (inFinder(y, x, s) || x === 6 || y === 6 || x === 8 && (y < 9 || y >= s - 8) || y === 8 && (x < 9 || x >= s - 8) || q.version >= 7 && ((y < 6 && x >= s - 11) || (x < 6 && y >= s - 11)) || inAlignment(y, x, q.version, s)) continue;
        var dark = q.modules[y][x];
        var m;
        switch (mask) {
          case 0: m = (x + y) % 2 === 0; break;
          case 1: m = y % 2 === 0; break;
          case 2: m = x % 3 === 0; break;
          case 3: m = (x + y) % 3 === 0; break;
          case 4: m = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
          case 5: m = (x * y) % 2 + (x * y) % 3 === 0; break;
          case 6: m = ((x * y) % 2 + (x * y) % 3) % 2 === 0; break;
          default: m = ((x + y) % 2 + (x * y) % 3) % 2 === 0;
        }
        bits.push(m ? !dark : dark);
      }
    }
  }
  return bits;
}

function deinterleave(codewords, version) {
  var sizes = BLOCKS[version], ec = EC[version], out = [];
  sizes.forEach(function () { out.push({ data: [], ec: [] }); });
  var pos = 0, maxData = Math.max.apply(null, sizes) - ec;
  for (var d = 0; d < maxData; d++) for (var b = 0; b < sizes.length; b++) if (d < sizes[b] - ec) out[b].data.push(codewords[pos++]);
  for (var e = 0; e < ec; e++) for (var c = 0; c < sizes.length; c++) out[c].ec.push(codewords[pos++]);
  return { blocks: out, used: pos };
}

function full(text, label) {
  var q = Qr.encode(text), s = q.size;
  check(label + ": size is 17 + 4 * version", s === 17 + 4 * q.version, "v" + q.version + " size " + s);

  // Finder patterns (three corners) and their light separators
  var findersOk = true;
  [[0, 0], [0, s - 7], [s - 7, 0]].forEach(function (p) {
    for (var dy = -1; dy <= 7; dy++) for (var dx = -1; dx <= 7; dx++) {
      var r = p[0] + dy, c = p[1] + dx;
      if (r < 0 || c < 0 || r >= s || c >= s) continue;
      var inside = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6;
      var dark = inside && Math.max(Math.abs(dx - 3), Math.abs(dy - 3)) !== 2;
      if (q.modules[r][c] !== dark) findersOk = false;
    }
  });
  check(label + ": three finder patterns in place", findersOk);

  var timingOk = true;
  for (var t = 8; t < s - 8; t++) if (q.modules[6][t] !== (t % 2 === 0) || q.modules[t][6] !== (t % 2 === 0)) timingOk = false;
  check(label + ": timing patterns alternate", timingOk);
  check(label + ": dark module present", q.modules[s - 8][8] === true);

  if (q.version >= 2) {
    var other = ALIGN[q.version][ALIGN[q.version].length - 1];
    var cx = other, cy = other, alignOk = true;
    for (var ay = -2; ay <= 2; ay++) for (var ax = -2; ax <= 2; ax++) {
      if (q.modules[cy + ay][cx + ax] !== (Math.max(Math.abs(ax), Math.abs(ay)) !== 1)) alignOk = false;
    }
    check(label + ": alignment pattern at (" + cx + "," + cy + ")", alignOk);
  }

  var f = readFormat(q);
  check(label + ": format bits decode (BCH) on both copies", f.first.valid && f.second.valid && f.same, JSON.stringify(f));
  check(label + ": format says level M and the chosen mask", f.first.level === 0 && f.first.mask === q.mask, "level " + f.first.level + " mask " + f.first.mask + " vs " + q.mask);

  // Reed-Solomon: every block must be a multiple of the generator (all syndromes zero)
  var de = deinterleave(q.codewords, q.version), syndOk = true;
  de.blocks.forEach(function (bl) {
    var all = bl.data.concat(bl.ec);
    for (var i = 0; i < EC[q.version]; i++) {
      var sum = 0;
      for (var k = 0; k < all.length; k++) sum = mul(sum, EXP[i]) ^ all[k];
      if (sum !== 0) syndOk = false;
    }
  });
  check(label + ": error-correction codewords are valid (syndromes zero)", syndOk);
  check(label + ": codeword count matches the version", de.used === q.codewords.length && q.codewords.length === BLOCKS[q.version].reduce(function (a, b) { return a + b; }, 0), q.codewords.length);

  // Scanner-style read-back of the data region
  var bits = readDataBits(q), need = de.blocks.reduce(function (a, bl) { return a + bl.data.length + bl.ec.length; }, 0) * 8;
  var cw = [];
  for (var i = 0; i < need; i += 8) { var v = 0; for (var j = 0; j < 8; j++) v = (v << 1) | (bits[i + j] ? 1 : 0); cw.push(v); }
  var de2 = deinterleave(cw, q.version), bytes = [];
  de2.blocks.forEach(function (bl) { bytes = bytes.concat(bl.data); });
  var stream = bytes.map(function (bb) { return bb.toString(2).padStart(8, "0"); }).join("");
  var mode = parseInt(stream.slice(0, 4), 2), countLen = q.version < 10 ? 8 : 16;
  var count = parseInt(stream.slice(4, 4 + countLen), 2);
  var dataBytes = [];
  for (var bi = 4 + countLen; bi < 4 + countLen + count * 8; bi += 8) dataBytes.push(parseInt(stream.slice(bi, bi + 8), 2));
  var decoded = Buffer.from(dataBytes).toString("utf8");
  check(label + ": data reads back from the matrix as the original text", mode === 4 && decoded === text, "mode " + mode + " count " + count);

  var dark = 0; q.modules.forEach(function (row) { row.forEach(function (d) { if (d) dark++; }); });
  check(label + ": roughly half the modules are dark", dark / (s * s) > 0.35 && dark / (s * s) < 0.65, (100 * dark / (s * s)).toFixed(1) + "%");
  return q;
}

var short = "https://a.b/c";
var url20 = "https://a.b/c?t=abcd";
var url120 = "https://mmuazhr.github.io/lancar/web/crew.html?t=" + "x".repeat(120 - "https://mmuazhr.github.io/lancar/web/crew.html?t=".length);
var utf8Text = "Kopi · 店 · \u00e9";

var q20 = full(url20, "20+ char URL");
var q120 = full(url120, "120-char URL");
full(short, "short text");
full(utf8Text, "UTF-8 text");
full("x".repeat(Qr.MAX_BYTES), "longest text that fits (" + Qr.MAX_BYTES + " bytes)");

var sampleUrl = "https://mmuazhr.github.io/lancar/web/crew.html?t=lancar-test-0000";
var qSample = full(sampleUrl, "sample crew URL");
check("a 20-character URL and a 120-character URL both encode", url20.length === 20 && url120.length === 120 && q20.size > 0 && q120.size > q20.size, url20.length + " -> v" + q20.version + ", " + url120.length + " -> v" + q120.version);

var again = Qr.encode(url120);
check("the same text always gives the same matrix", JSON.stringify(again.modules) === JSON.stringify(q120.modules) && again.mask === q120.mask);

var threw = false;
try { Qr.encode("y".repeat(Qr.MAX_BYTES + 1)); } catch (e) { threw = true; }
check("too-long text throws", threw);

var svg = Qr.toSvg(url20, { scale: 6, margin: 5 });
var paths = (svg.match(/<path /g) || []).length;
var fullSvg = q20.size + 10;
check("toSvg has one path and the right size", paths === 1 && svg.indexOf("width=\"" + (fullSvg * 6) + "\"") > 0 && svg.indexOf("viewBox=\"0 0 " + fullSvg + " " + fullSvg + "\"") > 0, svg.slice(0, 120));
check("toSvg default margin is 4 modules", Qr.toSvg(url20).indexOf("viewBox=\"0 0 " + (q20.size + 8) + " " + (q20.size + 8) + "\"") > 0, Qr.toSvg(url20).match(/viewBox="[^"]+"/)[0]);

var outDir = path.join(__dirname, "out");
fs.mkdirSync(outDir, { recursive: true });
var sample = Qr.toSvg("https://mmuazhr.github.io/lancar/web/crew.html?t=lancar-test-0000");
fs.writeFileSync(path.join(outDir, "qr-sample.svg"), sample);
check("sample written to web/tests/out/qr-sample.svg", fs.readFileSync(path.join(outDir, "qr-sample.svg"), "utf8") === sample);

console.log(failures ? failures + " of " + checks + " checks FAILED" : "ALL CHECKS PASSED (" + checks + " checks)");
process.exit(failures ? 1 : 0);
