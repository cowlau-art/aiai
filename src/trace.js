// Shows what one function of a generated contract does, line by line. It reads the Solidity itself, so the picture can't
// drift away from the code: every row is a real line, and a refusal lands on the line whose message came back.
const ASK = {
  'only payer': 'Is this the payer?',
  'only payee': 'Is this the person being paid?',
  'only approver': 'Is this someone who can approve?',
  'not funded': 'Is the money in?',
  'already funded': 'Has the money not been put in already?',
  'wrong amount': 'Is it the exact amount?',
  'no such step': 'Does this step exist?',
  'no such share': 'Does this share exist?',
  'already released': 'Is this step still unpaid?',
  'too late': 'Is it before the refund date?',
  'too early': 'Has enough time passed?',
  'already refunded': 'Has the refund not gone out already?',
  'nothing left': 'Is there anything left?',
  'nothing due': 'Is anything due?',
  'already cancelled': 'Is it still running?',
  'already voted': 'Is this their first vote on this step?',
  closed: 'Is the deal still open?',
  frozen: 'Is nobody arguing?',
  'only the two sides': 'Is this one of the two sides?',
  'one argument each': 'Is this their first argument?',
  'only the judge': 'Is this the judge?',
  'nothing to settle': 'Is there an argument to settle?',
  'more than is left': 'Is there enough left?',
  'only the insurer': 'Is this the insurer?',
  'only the person covered': 'Is this the person who’s covered?',
  'not on offer': 'Is the payout money already in?',
  'already started': 'Has the cover not started already?',
  'not started': 'Has the cover started?',
  'already settled': 'Is it still undecided?',
  'cover has ended': 'Is the cover still running?',
  'still covered': 'Has the cover ended?',
  'only Chainlink': 'Did this come from Chainlink?',
  'not our workflow': 'Is it the right Chainlink workflow?',
  'only the buyer': 'Is this the buyer?',
  "the count can't go down": 'Is the count at least as high as last time?',
  'unknown report': 'Is it a report this contract knows?',
  'no price': 'Does Chainlink have a price?',
  'old price': 'Is the price less than three hours old?',
  'only the borrower': 'Is this the borrower?',
  'only the lender': 'Is this the lender?',
  'no deposit yet': 'Is the ETH locked up?',
  'already lent': 'Has the money not been lent already?',
  'nothing to cancel': 'Is there something to call off?',
  'not lent yet': 'Has the money been lent?',
  'loan is over': 'Is the loan still running?',
  'the loan is healthy': 'Is it late, or is the ETH worth too little?',
  'only the owner': 'Is this the owner?',
  'already open': 'Is it not open yet?',
  'not open': 'Is the pool open?',
  'nothing sent': 'Did they send anything?',
  'price moved': 'Is the result as good as they asked for?',
  'sold out': 'Are there tickets left?',
  'not your ticket': 'Is it their ticket?',
  'price is too high': 'Is the price allowed?',
  'not for sale': 'Is it for sale?',
  'price changed': 'Is it still the price they saw?',
  'already yours': 'Is it someone else’s ticket?',
  'not allowed that much': 'Were they allowed to spend that much?',
  'not enough coins': 'Are there enough coins?',
  'bad address': 'Is it a real address?',
  'not on the list': 'Are they on the list?',
  'already claimed': 'Is this their first claim?',
  'already swept': 'Is it still there to take?',
  'only members': 'Is this a member?',
  'a vote is open': 'Is no vote open?',
  'the fund is spent': 'Is there still money in the fund?',
  'too small': 'Is it enough for a share?',
  'put money in first': 'Do they have money in the fund?',
  'more than the fund has': 'Does the fund have that much?',
  'no vote is open': 'Is a vote open?',
  'the vote is over': 'Is there time left to vote?',
  'still voting': 'Has the time run out?',
  'over the daily limit': 'Is it inside the daily limit?',
  'not enough money': 'Is there enough money?',
  'only the helpers': 'Is this one of the helpers?',
  'not the latest request': 'Is this the request that’s waiting?',
  'already agreed': 'Is this the first time they agreed?',
  'already waiting': 'Is no handover already waiting?',
  'nothing waiting': 'Is a handover waiting?',
};
const IF = [
  [/^what == 4/, 'Is it a report about the weather?'],
  [/^value [<>] LIMIT/, 'Did it cross the limit?'],
  [/^what == 2/, 'Is it a report from the sensor?'],
  [/^what == 3/, 'Is it a report about the price?'],
  [/^needed > DEPOSIT/, 'Is the deposit too small to cover it?'],
  [/^yesShares/, 'Is that enough of the money?'],
  [/dayStart/, 'Has a new day started?'],
  [/^agreed == NEED/, 'Is that enough people?'],
  [/^backing/, 'Is that enough people?'],
  [/^dollars > 0/, 'Are there dollars to pay out?'],
  [/^coins > 0/, 'Is there ETH to pay out?'],
];
const DO = [
  [/^latest = value/, 'Write down the number'],
  [/^badHours = /, 'Write down the new count'],
  [/^loss = |^uint256 loss = /, 'Work out how much was lost'],
  [/^uint256 cut = /, 'Work out what comes off'],
  [/^extraDays = /, 'Move the dates'],
  [/^costRise = /, 'Write down the new cost'],
  [/^uint256 extra = /, 'Work out the extra cost'],
  [/^uint256 needed = /, 'Turn the dollars into ETH at that price'],
  [/^uint256 (paid|taken) = /, 'Take that much from the deposit, or all of it'],
  [/^unpaid = /, 'Write down what’s still unpaid'],
  [/^(settled|closed) = true/, 'Close the deal'],
  [/^funded = true|^deposited = true/, 'Write down that the money is in'],
  [/^(startedAt|lentAt) = block/, 'Start the clock'],
  [
    /^owed(Eth)?\[(\w+)\] \+=/,
    m =>
      `Set money aside for ${/^payTo$/.test(m[2]) ? 'whoever they chose' : m[2] === 'from' ? 'the seller' : m[2] === 'maker' ? 'the maker' : 'the ' + m[2]}`,
  ],
  [/^owed\[msg.sender\] \+=/, 'Set their part aside for them'],
  [/^_take\(/, 'Take in the dollars'],
  [/^opened = true/, 'Open the pool'],
  [/^uint256 (bought|got) = quote/, 'Work out the trade from the pool’s formula'],
  [
    /^(coins|dollars) (\+|-)=/,
    m =>
      `${m[2] === '+' ? 'Add' : 'Take'} the ${m[1] === 'coins' ? 'ETH' : 'dollars'} ${m[2] === '+' ? 'to' : 'from'} the pool`,
  ],
  [/^(coins|dollars) = 0/, m => `Empty the pool of ${m[1] === 'coins' ? 'ETH' : 'dollars'}`],
  [/^_sendEth\(/, 'Send the ETH'],
  [/^sold\+\+/, 'Count the ticket'],
  [/^_move\(from, msg/, 'Hand over the ticket'],
  [/^_move\(address\(0\)/, 'Make the ticket theirs'],
  [/^asking\[id\] = price/, 'Write down the new price'],
  [/^asking\[id\] = 0/, 'Take it off sale'],
  [/^uint256 share = /, 'Work out the resale cut'],
  [/^allowance.* = amount/, 'Write down the limit'],
  [/^allowance.* -= /, 'Use up that much of the limit'],
  [/^claimed\[msg/, 'Write down that they claimed'],
  [/^swept = true/, 'Write down that it was taken'],
  [/^balanceOf\[from\] -=/, 'Take the coins from one side'],
  [/^balanceOf\[to\] \+=/, 'Give them to the other'],
  [/^shares\[msg.sender\] \+=/, 'Give them their share'],
  [/^shares\[msg.sender\] = 0/, 'Cancel their share'],
  [/^pot \+=/, 'Add it to the pot'],
  [/^pot -=/, 'Take it out of the pot'],
  [/^voting = true/, 'Open the vote'],
  [/^voting = false/, 'Close the vote'],
  [/^endsAt = /, 'Set the deadline'],
  [/^yesShares \+=/, 'Count their money as a yes'],
  [/^uint256 part = /, 'Work out their part of the pot'],
  [/^spentToday \+=/, 'Add it to today’s spending'],
  [/^spentToday = 0/, 'Reset today’s spending'],
  [/^request\+\+/, 'Give the request a new number'],
  [/^agreed\+\+|^backing.*\+\+/, 'Count them'],
  [/^readyAt = block/, 'Start the waiting time'],
  [/^readyAt = 0/, 'Clear the handover'],
  [/^owner = nextOwner/, 'Hand over the wallet'],
  [/transferFrom/, 'Take in the money'],
  [/fundedAt = block/, 'Start the clock'],
  [/votes\[i\]\+\+/, 'Count the vote'],
  [/^released\[i\] = true/, 'Mark this step as paid'],
  [/cut = \(/, 'Work out the late penalty'],
  [/held = \(/, 'Work out what to hold back'],
  [/heldUntil\[i\] =/, 'Set the date it can be released'],
  [/amount = earned/, 'Count what’s been earned since last time'],
  [/left = TOTAL - earned/, 'Count what hasn’t been earned'],
  [/amount = due/, 'Work out their share'],
  [/^(claimed|released\[i\]) \+=/, 'Write down what they took'],
  [/(refunded = true|cancelledAt = block)/, 'Write down that it ended here'],
  [/frozenAt = block/, 'Stop everything'],
  [/frozenAt = 0/, 'Start again'],
  [/closed = true/, 'End the deal'],
  [/^heldPart\[i\] = 0/, 'Clear the holdback'],
  [/_owe\(payer/, 'Set the payer’s money aside for them'],
  [/_owe\(payee/, 'Set the payee’s money aside for them'],
  [/^owed\[msg.sender\] = 0/, 'Clear their balance before paying'],
  [/^_send\(/, 'Send the money'],
];

const INSIDE = /\b(_fromChainlink|_price|_move)\(/;
export function trace(code, fn, r) {
  const all = code.split('\n'),
    rows = [],
    head = all.findIndex(l => l.startsWith(`    function ${fn}(`) && l.endsWith('{'));
  if (head < 0) return null;
  let over = false;
  const add = (i, x, state) => rows.push({ line: i + 1, code: all[i].trim(), ...x, state: over ? 'skipped' : state });
  const close = i => {
    const pad = /^ */.exec(all[i])[0];
    let j = i + 1;
    while (all[j] !== pad + '}') j++;
    return j;
  };
  const went = (cond, from, to) =>
    r.if && cond in r.if ? r.if[cond] : r.ok ? true : all.slice(from, to).some(l => l.includes(`"${r.why}"`));
  const read = (from, to) => {
    for (let i = from; i < to; i++) {
      const s = all[i].trim(),
        check =
          /^(?:require\(.*|revert\()"([^"]+)"\);$/.exec(s)?.[1] ??
          (/_voter\(msg\.sender\)/.test(s) ? 'only approver' : null),
        block = /^if \((.*)\) \{$/.exec(s),
        one = /^if \((.*?)\) (?!return)/.exec(s),
        sub = INSIDE.exec(s),
        act = DO.find(([re]) => re.test(s));
      if (check) {
        const bad = !over && !r.ok && check === r.why;
        add(i, { text: ASK[check] || check, why: check, check: true }, bad ? 'no' : 'yes');
        if (bad) over = true;
      } else if (block) {
        const end = close(i),
          yes = went(block[1], i, end),
          text = IF.find(([re]) => re.test(block[1]));
        if (text) add(i, { text: text[1], check: true }, yes ? 'yes' : 'nope');
        if (yes) read(i + 1, end);
        i = end;
      } else if (/^if .* return;$/.test(s)) {
        const text = /VOTES_NEEDED/.test(s) ? 'Are there enough votes yet?' : null;
        if (text) add(i, { text, check: true }, r.vote ? 'wait' : 'yes');
        if (r.vote) over = true;
      } else if (s === 'return;') {
        if (!over) return (over = true);
      } else if (one && r.if && one[1] in r.if) {
        if (r.if[one[1]]) add(i, { text: IF.find(([re]) => re.test(one[1]))?.[1] || s, check: true }, 'yes');
      } else {
        if (act) {
          const m = act[0].exec(s);
          add(i, { text: typeof act[1] === 'function' ? act[1](m) : act[1] }, 'yes');
        }
        if (sub) {
          const at = all.findIndex(l => l.startsWith(`    function ${sub[1]}(`));
          if (at > 0) read(at + 1, close(at));
        }
      }
    }
  };
  for (const [, m] of all[head].matchAll(/ (live|member|guard)(?= )/g)) {
    const at = all.findIndex(l => l.startsWith(`    modifier ${m}()`));
    if (at > 0) read(at + 1, close(at));
  }
  read(head + 1, close(head));
  return rows;
}
