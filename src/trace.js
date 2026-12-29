// Shows what one function of a generated contract does, line by line. It reads the Solidity itself, so the picture can't
// drift away from the code: every row is a real line, and a refusal lands on the line whose message came back.
// The question each check asks, by the message it refuses with.
const QUESTIONS = {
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
// The question each "if" asks, by its condition.
const BRANCHES = [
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
const OWED_TO = { payTo: 'whoever they chose', from: 'the seller' };
const POOL_SIDE = { coins: 'ETH', dollars: 'dollars' };
// What the other lines do. Lines that aren't here are left out of the picture.
const ACTIONS = [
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
  [/^owed(Eth)?\[(\w+)\] \+=/, ([, , who]) => `Set money aside for ${OWED_TO[who] || 'the ' + who}`],
  [/^owed\[msg.sender\] \+=/, 'Set their part aside for them'],
  [/^_take\(/, 'Take in the dollars'],
  [/^opened = true/, 'Open the pool'],
  [/^uint256 (bought|got) = quote/, 'Work out the trade from the pool’s formula'],
  [
    /^(coins|dollars) (\+|-)=/,
    ([, side, sign]) =>
      `${sign === '+' ? 'Add' : 'Take'} the ${POOL_SIDE[side]} ${sign === '+' ? 'to' : 'from'} the pool`,
  ],
  [/^(coins|dollars) = 0/, ([, side]) => `Empty the pool of ${POOL_SIDE[side]}`],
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

// Functions whose lines are shown in place of the call to them.
const SHOWN_INLINE = /\b(_fromChainlink|_price|_move)\(/;
const REQUIRE = /^(?:require\(.*|revert\()"([^"]+)"\);$/;
const questionFor = condition => BRANCHES.find(([pattern]) => pattern.test(condition))?.[1];

// Lists the lines that `fn` ran, given what the simulator said about it. Each row has a state: "yes" (a check passed or a
// line ran), "nope" (an if that was skipped), "wait" (not enough votes yet), "no" (the refusal), or "skipped" (never reached).
export function trace(code, fn, result) {
  const source = code.split('\n');
  const start = source.findIndex(line => line.startsWith(`    function ${fn}(`) && line.endsWith('{'));
  if (start < 0) return null;
  const rows = [];
  let isOver = false; // after a refusal or an early return, the rest never ran

  const add = (index, row, state) =>
    rows.push({ line: index + 1, code: source[index].trim(), ...row, state: isOver ? 'skipped' : state });

  // The closing brace of the block that opens on this line has the same indent.
  const endOfBlock = index => {
    const indent = /^ */.exec(source[index])[0];
    return source.indexOf(indent + '}', index + 1);
  };

  // Whether an if block ran. The simulator says so when it matters. Otherwise it did, unless the refusal came from
  // somewhere else.
  const didRun = (condition, from, to) => {
    if (result.branches && condition in result.branches) return result.branches[condition];
    return result.ok || source.slice(from, to).some(line => line.includes(`"${result.why}"`));
  };

  const addCheck = (index, why) => {
    const refused = !isOver && !result.ok && why === result.why;
    add(index, { text: QUESTIONS[why] || why, why, check: true }, refused ? 'no' : 'yes');
    if (refused) isOver = true;
  };

  const readLines = (from, to) => {
    for (let i = from; i < to; i++) {
      const line = source[i].trim();
      const why = REQUIRE.exec(line)?.[1] ?? (line.includes('_voter(msg.sender)') ? 'only approver' : null);
      const block = /^if \((.*)\) \{$/.exec(line)?.[1];
      const oneLiner = /^if \((.*?)\) (?!return)/.exec(line)?.[1];
      if (why) {
        addCheck(i, why);
      } else if (block) {
        const end = endOfBlock(i);
        const ran = didRun(block, i, end);
        const question = questionFor(block);
        if (question) add(i, { text: question, check: true }, ran ? 'yes' : 'nope');
        if (ran) readLines(i + 1, end);
        i = end;
      } else if (/^if .* return;$/.test(line)) {
        if (line.includes('VOTES_NEEDED'))
          add(i, { text: 'Are there enough votes yet?', check: true }, result.vote ? 'wait' : 'yes');
        if (result.vote) isOver = true;
      } else if (line === 'return;') {
        if (!isOver) {
          isOver = true;
          return;
        }
      } else if (oneLiner && result.branches && oneLiner in result.branches) {
        if (result.branches[oneLiner]) add(i, { text: questionFor(oneLiner) || line, check: true }, 'yes');
      } else {
        const [pattern, text] = ACTIONS.find(([pattern]) => pattern.test(line)) || [];
        if (pattern) add(i, { text: typeof text === 'function' ? text(pattern.exec(line)) : text }, 'yes');
        const inline = SHOWN_INLINE.exec(line);
        if (inline) readBodyOf(`    function ${inline[1]}(`);
      }
    }
  };
  const readBodyOf = opening => {
    const index = source.findIndex(line => line.startsWith(opening));
    if (index > 0) readLines(index + 1, endOfBlock(index));
  };

  // Modifiers run before the function's own lines.
  for (const [, modifier] of source[start].matchAll(/ (live|member|guard)(?= )/g))
    readBodyOf(`    modifier ${modifier}()`);
  readLines(start + 1, endOfBlock(start));
  return rows;
}
