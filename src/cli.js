#!/usr/bin/env node
// aiai "Pay Ana $500 when the design is approved, or refund it after 30 days."
import { build } from './index.js';
const text = process.argv.slice(2).join(' ');
if (!text) {
  console.error(
    'Usage: aiai "Pay Ana $500 when the design is approved. Refund me after 30 days." > Escrow.sol\nPut the deal in single quotes, or your shell will eat the $.',
  );
  process.exit(2);
}
const r = build(text);
const icon = { error: 'x', question: '?', assumed: '-' };
if (r.ok) console.error(r.readback);
for (const i of r.issues) console.error(`${icon[i.level]} ${i.text}`);
if (!r.ok) process.exit(1);
console.log(r.code);
