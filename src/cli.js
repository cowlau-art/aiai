#!/usr/bin/env node
// aiai 'Pay Ana $500 when the design is approved. Refund me after 30 days.' > Escrow.sol
import { build } from './index.js';

const MARKS = { error: 'x', question: '?', assumed: '-' };
const text = process.argv.slice(2).join(' ');
if (!text) {
  console.error(
    "Usage: aiai 'Pay Ana $500 when the design is approved. Refund me after 30 days.' > Escrow.sol\nPut the deal in single quotes, or your shell will eat the $.",
  );
  process.exit(2);
}

const result = build(text);
if (result.ok) console.error(result.readback);
for (const issue of result.issues) console.error(`${MARKS[issue.level]} ${issue.text}`);
if (!result.ok) process.exit(1);
console.log(result.code);
