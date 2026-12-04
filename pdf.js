'use strict';

const zlib = require('node:zlib');

/**
 * Extracts readable text from a PDF buffer using pure Node.js (supports FlateDecode streams,
 * parentheses literal strings, hex UTF-16BE strings, and fallback plain text).
 */
function extractPdfText(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer);

  // If the file is plain text / markdown rather than %PDF-, decode directly
  const head = buffer.subarray(0, 16).toString('latin1');
  if (!head.includes('%PDF')) {
    return cleanText(buffer.toString('utf8'));
  }

  const raw = buffer.toString('latin1');
  const chunks = [];

  // Scan all PDF stream ... endstream blocks
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  while ((match = streamRe.exec(raw)) !== null) {
    const startIdx = match.index + match[0].indexOf(match[1]);
    const endIdx = startIdx + match[1].length;
    const streamBuf = buffer.subarray(startIdx, endIdx);

    // Inspect preceding dictionary for /FlateDecode
    const dictWindow = raw.slice(Math.max(0, match.index - 400), match.index);
    const isFlate = /\/FlateDecode\b/.test(dictWindow);

    let decoded = null;
    if (isFlate) {
      try {
        decoded = zlib.inflateSync(streamBuf);
      } catch {
        try {
          decoded = zlib.inflateRawSync(streamBuf);
        } catch {
          decoded = null;
        }
      }
    } else if (!/\/Subtype\s*\/Image\b/.test(dictWindow)) {
      decoded = streamBuf;
    }

    if (decoded) {
      const text = extractTextOperators(decoded.toString('latin1'));
      if (text.trim()) chunks.push(text);
    }
  }

  // Fallback: extract text operators directly from raw if no streams yielded text
  if (!chunks.length) {
    const direct = extractTextOperators(raw);
    if (direct.trim()) chunks.push(direct);
  }

  let result = cleanText(chunks.join('\n'));
  if (result.length > 40000) result = result.slice(0, 40000);
  return result;
}

function extractTextOperators(content) {
  const out = [];
  // Match BT ... ET text object blocks
  const btRe = /BT([\s\S]*?)ET/g;
  let m;
  let foundBt = false;
  while ((m = btRe.exec(content)) !== null) {
    foundBt = true;
    out.push(parseTextBlock(m[1]));
  }
  if (!foundBt && /\(.*?\)\s*Tj|\[.*?\]\s*TJ/.test(content)) {
    out.push(parseTextBlock(content));
  }
  return out.join('\n');
}

function parseTextBlock(block) {
  const parts = [];
  let i = 0;
  const len = block.length;
  while (i < len) {
    const ch = block[i];
    if (ch === '(') {
      let depth = 1;
      let s = '';
      i++;
      while (i < len && depth > 0) {
        const c = block[i];
        if (c === '\\') {
          const next = block[i + 1] || '';
          if (next === 'n') { s += '\n'; i += 2; continue; }
          if (next === 'r') { s += ' '; i += 2; continue; }
          if (next === 't') { s += ' '; i += 2; continue; }
          if (/[0-7]/.test(next)) {
            const oct = block.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)[0];
            s += String.fromCharCode(parseInt(oct, 8));
            i += 1 + oct.length;
            continue;
          }
          s += next;
          i += 2;
          continue;
        }
        if (c === '(') depth++;
        else if (c === ')') {
          depth--;
          if (depth === 0) { i++; break; }
        }
        s += c;
        i++;
      }
      parts.push(decodePdfString(s));
    } else if (ch === '<' && block[i + 1] !== '<') {
      const end = block.indexOf('>', i + 1);
      if (end !== -1) {
        const hex = block.slice(i + 1, end).replace(/\s+/g, '');
        if (/^[0-9a-fA-F]+$/.test(hex) && hex.length >= 2) {
          parts.push(decodeHexString(hex));
        }
        i = end + 1;
      } else {
        i++;
      }
    } else {
      if (block.slice(i, i + 2) === 'T*' || block.slice(i, i + 2) === 'TD' || block.slice(i, i + 2) === 'Td') {
        parts.push(' ');
      }
      i++;
    }
  }
  return parts.join('');
}

function decodePdfString(s) {
  if (s.startsWith('\xfe\xff')) {
    let out = '';
    for (let i = 2; i + 1 < s.length; i += 2) {
      out += String.fromCharCode((s.charCodeAt(i) << 8) | s.charCodeAt(i + 1));
    }
    return out;
  }
  return s;
}

function decodeHexString(hex) {
  if (hex.startsWith('FEFF') || hex.startsWith('feff')) {
    let out = '';
    for (let i = 4; i + 3 < hex.length; i += 4) {
      out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
    }
    return out;
  }
  // Try UTF-8 or Latin1
  const bytes = Buffer.from(hex.length % 2 ? hex + '0' : hex, 'hex');
  const utf = bytes.toString('utf8');
  return /[\uFFFD]/.test(utf) ? bytes.toString('latin1') : utf;
}

function cleanText(t) {
  return String(t || '')
    .replace(/\u0000/g, '')
    .replace(/[^\S\r\n]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

module.exports = { extractPdfText };
