// Nine kinds of smart contract beyond simple payments. Each one is a few exact sentences, the Solidity they turn into, and
// the same rules in JavaScript. test/kinds.test.js plays them side by side.
import {
  $,
  DUR,
  E,
  INT,
  LIST,
  MONEY,
  NAME,
  NUM,
  PCT,
  TITLE,
  about,
  books,
  bps,
  cents,
  cents2,
  contract,
  dur,
  eth,
  int,
  list,
  low,
  names,
  no,
  num,
  pct,
  s_,
  same,
  up,
  usd,
  who,
  whole,
  yes,
} from './shared.js';
import { sayDuration as say, seconds } from './units.js';
const N = `(${NAME})`,
  M = `(${MONEY})`,
  D = `(${DUR})`,
  sec = (n, v) => [n, seconds(v), say(v) + ', in seconds'],
  money = (n, v) => [n, v, $(v)],
  own = w => (w === 'You' ? 'your' : 'their'),
  min = (a, b) => (a < b ? a : b),
  ONE = 10n ** 20n;
const HOURS = [
    ['1 hour', 3600],
    ['1 day', 86400],
  ],
  skip = v => [say(v), seconds(v)];

const cover = {
  id: 'cover',
  cat: 'Insurance',
  oracle: 'facts',
  says: {
    who: {
      type: 'pay',
      re: `${N} covers? ${N} for ${M}`,
      read: m => ({ insurer: who(m[1]), covered: who(m[2]), amount: usd(m[3]) }),
    },
    premium: {
      type: 'refund',
      re: `${N} pays? ${M} for it`,
      read: m => ({ buyer: who(m[1]), premium: usd(m[2]) }),
      ask: d => [
        'What does the cover cost?',
        [`${up(d.covered)} ${s_(d.covered, 'pay')} $25 for it`, `${up(d.covered)} ${s_(d.covered, 'pay')} $100 for it`],
      ],
    },
    test: {
      re: `Pay out if (the [A-Za-z0-9 ]{2,40}?) is (above|below) ${NUM} ([a-z]+(?: [a-z]+){0,2})`,
      read: m => ({ thing: m[1], op: m[2], limit: cents(m[3]), unit: m[4] }),
      ask: () => [
        'What has to happen for it to pay?',
        ['Pay out if the flight delay is above 120 minutes', 'Pay out if the rain is below 10 millimeters'],
      ],
    },
    end: {
      type: 'time',
      re: `Cover ends after ${D}`,
      read: m => ({ lasts: dur(m[1]) }),
      ask: () => ['When does the cover end?', ['Cover ends after 7 days', 'Cover ends after 90 days']],
    },
  },
  check: d =>
    [
      same(d.insurer, d.covered) && 'Nobody can insure themselves here.',
      d.buyer.toLowerCase() !== d.covered.toLowerCase() &&
        `${up(d.covered)} ${d.covered === 'You' ? 'are' : 'is'} covered, so ${low(d.covered)} ${s_(d.covered, 'pay')} for it.`,
      seconds(d.lasts) < 1 && 'The cover has to last some time.',
    ].filter(Boolean),
  restate: d =>
    `${up(d.insurer)} ${s_(d.insurer, 'cover')} ${low(d.covered)} for ${$(d.amount)}. ${up(d.covered)} ${s_(d.covered, 'pay')} ${$(d.premium)} for it. Pay out if ${d.thing} is ${d.op} ${num(d.limit)} ${d.unit}. Cover ends after ${say(d.lasts)}.`,
  code: (d, h) =>
    contract('Cover', d, {
      ...h,
      uses: 'usd owed report',
      consts: [
        money('AMOUNT', d.amount),
        money('PREMIUM', d.premium),
        ['LIMIT', d.limit, `${d.thing}: ${num(d.limit)} ${d.unit}, in hundredths`, 'int256'],
        sec('LASTS', d.lasts),
      ],
      people: [
        ['insurer', d.insurer],
        ['covered', d.covered],
      ],
      vars: `
    bool public funded;
    uint256 public startedAt;
    bool public settled;
    int256 public latest; // the last number Chainlink reported, in hundredths
`,
      body: `
    // The insurer puts in the whole payout first, so the money is there before anyone buys.
    function fund() external {
        require(msg.sender == insurer, "only the insurer");
        require(!funded, "already funded");
        funded = true;
        _take(AMOUNT);
    }

    // Paying the premium starts the cover.
    function buy() external {
        require(msg.sender == covered, "only the person covered");
        require(funded && !settled, "not on offer");
        require(startedAt == 0, "already started");
        startedAt = block.timestamp;
        owed[insurer] += PREMIUM;
        _take(PREMIUM);
    }

    // Chainlink reports the number. If it crosses the limit, the claim is paid. Nobody has to file one.
    function onReport(bytes calldata metadata, bytes calldata report) external {
        _fromChainlink(metadata);
        (, int256 value) = abi.decode(report, (uint256, int256));
        require(startedAt != 0, "not started");
        require(!settled, "already settled");
        require(block.timestamp < startedAt + LASTS, "cover has ended");
        latest = value;
        if (value ${d.op === 'above' ? '>' : '<'} LIMIT) {
            settled = true;
            owed[covered] += AMOUNT;
        }
    }

    // If nothing happened, the insurer gets the payout money back.
    function finish() external {
        require(msg.sender == insurer, "only the insurer");
        require(funded && !settled, "nothing left");
        require(startedAt == 0 || block.timestamp >= startedAt + LASTS, "still covered");
        settled = true;
        owed[insurer] += AMOUNT;
    }
`,
    }),
  sim: d => {
    const B = books(d, [d.insurer, d.covered]),
      { S, F } = B,
      A = BigInt(d.amount),
      P = BigInt(d.premium),
      L = Number(d.limit),
      end = () => S.start + seconds(d.lasts),
      hit = v => (d.op === 'above' ? v > L : v < L);
    Object.assign(S, { funded: false, start: null, settled: false, latest: 0, paid: false });
    F.fund = w =>
      w !== d.insurer
        ? no('only the insurer')
        : S.funded
          ? no('already funded')
          : ((S.funded = true), B.take(w, A), yes(`${up(w)} put in ${$(A)}.`));
    F.buy = w =>
      w !== d.covered
        ? no('only the person covered')
        : !S.funded || S.settled
          ? no('not on offer')
          : S.start !== null
            ? no('already started')
            : ((S.start = S.now),
              B.take(w, P),
              B.owe(d.insurer, P),
              yes(`${up(w)} paid ${$(P)}. The cover has started.`));
    F.onReport = (w, _, v) => {
      if (w !== 'Chainlink') return no('only Chainlink');
      if (S.start === null) return no('not started');
      if (S.settled) return no('already settled');
      if (S.now >= end()) return no('cover has ended');
      S.latest = v;
      const x = hit(v);
      if (x) {
        S.settled = S.paid = true;
        B.owe(d.covered, A);
      }
      return yes(
        `Chainlink reported ${num(v)} ${d.unit}. ${x ? `That’s ${d.op} ${num(L)}, so ${$(A)} is ready for ${low(d.covered)}.` : `That isn’t ${d.op} ${num(L)}, so nothing is paid.`}`,
        { if: { [`value ${d.op === 'above' ? '>' : '<'} LIMIT`]: x } },
      );
    };
    F.finish = w =>
      w !== d.insurer
        ? no('only the insurer')
        : !S.funded || S.settled
          ? no('nothing left')
          : S.start !== null && S.now < end()
            ? no('still covered')
            : ((S.settled = true), B.owe(w, A), yes(`Nothing happened, so ${$(A)} goes back to ${low(w)}.`));
    B.moves = () => [
      { who: d.insurer, label: `Put in ${$(A)}`, fn: 'fund' },
      { who: d.covered, label: `Buy the cover for ${$(P)}`, fn: 'buy' },
      B.out(d.covered),
      { who: d.insurer, label: 'Take the payout money back', fn: 'finish' },
      B.out(d.insurer),
      {
        who: 'A stranger',
        label: 'Fake a Chainlink report',
        fn: 'onReport',
        args: [0, d.op === 'above' ? L + 100 : L - 100],
      },
    ];
    const span = Math.max(Math.abs(L) / 2, 200),
      sign = d.op === 'above' ? 1 : -1,
      good = Math.round(L + sign * span),
      dull = Math.round(L - sign * span);
    B.facts = [
      { label: `${up(d.thing.replace(/^the /, ''))}: ${num(good)} ${d.unit}`, args: [0, good], lie: dull },
      { label: `${up(d.thing.replace(/^the /, ''))}: ${num(dull)} ${d.unit}`, args: [0, dull], lie: good },
      { label: `Exactly ${num(L)} ${d.unit}`, args: [0, L], lie: good },
    ];
    B.tell = a => `${num(a[1])} ${d.unit}`;
    B.views = () => [
      ['funded', [], S.funded],
      ['settled', [], S.settled],
      ['latest', [], BigInt(S.latest)],
    ];
    B.lines = () => [
      S.settled
        ? S.paid
          ? 'Paid out.'
          : 'Over. Nothing happened.'
        : S.start !== null
          ? S.now < end()
            ? `Covered until day ${Math.ceil(end() / 86400)}`
            : 'The cover has ended.'
          : S.funded
            ? 'Waiting for the premium.'
            : 'Waiting for the insurer’s money.',
    ];
    B.flow = [
      ['Payout goes in', $(A), 'fund'],
      ['Premium starts it', $(P), 'buy'],
      ['Chainlink reports', d.thing, 'onReport'],
      [`${up(d.op)} ${num(L)} ${d.unit}?`, 'the contract compares', r => r.if && Object.values(r.if)[0] && 'onReport'],
      [`${up(d.covered)} ${d.covered === 'You' ? 'get' : 'gets'} paid`, 'no claim form', 'withdraw'],
    ];
    B.side = [['The cover ends', `${low(d.insurer)} ${s_(d.insurer, 'take')} the money back`, 'finish']];
    B.jumps = [...HOURS, skip(d.lasts)];
    return B;
  },
  random: r => ({
    insurer: 'Zed',
    covered: r.pick(['Ana', 'You']),
    amount: r.cash(),
    premium: r.cash(),
    thing: r.pick(['the flight delay', 'the wind in Miami', 'the rain']),
    op: r.pick(['above', 'below']),
    limit: String(r.int(0, 30000)),
    unit: r.pick(['minutes', 'millimeters', 'miles per hour']),
    lasts: r.days(20),
  }),
};

const delivery = {
  id: 'delivery',
  cat: 'Shipping and sensors',
  oracle: 'facts',
  says: {
    who: {
      type: 'pay',
      re: `${N} pays? ${N} ${M} when Chainlink reports the delivery`,
      read: m => ({ buyer: who(m[1]), seller: who(m[2]), amount: usd(m[3]) }),
    },
    heat: {
      re: `Each hour (above|below) (-?\\d{1,3}) degrees takes off ${PCT},? up to ${PCT}`,
      read: m => ({ heat: { op: m[1], at: Number(m[2]), rate: bps(m[3]), max: bps(m[4]) } }),
      type: 'cancel',
    },
    back: {
      type: 'refund',
      re: `Refund ${N} after ${D}`,
      read: m => ({ refundTo: who(m[1]), refundAfter: dur(m[2]) }),
      ask: d => [
        'What if it never arrives?',
        [`Refund ${low(d.buyer)} after 30 days`, `Refund ${low(d.buyer)} after 60 days`],
      ],
    },
  },
  check: d =>
    [
      same(d.buyer, d.seller) && 'The buyer and the seller are the same.',
      d.refundTo.toLowerCase() !== d.buyer.toLowerCase() &&
        `A refund goes back to whoever paid, which is ${low(d.buyer)}.`,
      seconds(d.refundAfter) < 1 && 'The refund date has to be later.',
      d.heat &&
        (d.heat.rate < 1 || d.heat.rate > d.heat.max || d.heat.max > 10000) &&
        'The temperature penalty has to be above 0%, and its limit can’t be smaller than that or over 100%.',
    ].filter(Boolean),
  restate: d =>
    `${up(d.buyer)} ${s_(d.buyer, 'pay')} ${low(d.seller)} ${$(d.amount)} when Chainlink reports the delivery.${d.heat ? ` Each hour ${d.heat.op} ${d.heat.at} degrees takes off ${pct(d.heat.rate)}, up to ${pct(d.heat.max)}.` : ''} Refund ${low(d.buyer)} after ${say(d.refundAfter)}.`,
  code: (d, h) =>
    contract('Delivery', d, {
      ...h,
      uses: 'usd owed report',
      consts: [
        money('AMOUNT', d.amount),
        sec('REFUND_AFTER', d.refundAfter),
        ...(d.heat
          ? [
              [
                'HOUR_COSTS',
                d.heat.rate,
                `${pct(d.heat.rate)} for each hour ${d.heat.op} ${d.heat.at} degrees, in hundredths of a percent`,
              ],
              ['MOST', d.heat.max, pct(d.heat.max)],
            ]
          : []),
      ],
      people: [
        ['buyer', d.buyer],
        ['seller', d.seller],
      ],
      vars: `
    uint256 public fundedAt;
    bool public settled;
${d.heat ? '    uint256 public badHours; // hours outside the temperature limit, counted by the sensor\n' : ''}`,
      body: `
    function fund() external {
        require(msg.sender == buyer, "only the buyer");
        require(fundedAt == 0, "already funded");
        fundedAt = block.timestamp;
        _take(AMOUNT);
    }

    // Report 1 is the delivery.${d.heat ? ' Report 2 is the number of bad hours the sensor has counted so far.' : ''}
    function onReport(bytes calldata metadata, bytes calldata report) external {
        _fromChainlink(metadata);
        (uint256 what, ${d.heat ? 'int256 value' : ''}) = abi.decode(report, (uint256, int256));
        require(fundedAt != 0, "not funded");
        require(!settled, "already settled");
        require(block.timestamp < fundedAt + REFUND_AFTER, "too late");
${
  d.heat
    ? `        if (what == 2) {
            require(value >= 0 && uint256(value) >= badHours, "the count can't go down");
            badHours = uint256(value);
            return;
        }
`
    : ''
}        require(what == 1, "unknown report");
        settled = true;
${
  d.heat
    ? `        uint256 loss = badHours < MOST / HOUR_COSTS + 1 ? badHours * HOUR_COSTS : MOST;
        uint256 cut = (AMOUNT * loss) / 10000;
        owed[buyer] += cut;
        owed[seller] += AMOUNT - cut;
`
    : '        owed[seller] += AMOUNT;\n'
}    }

    function refund() external {
        require(msg.sender == buyer, "only the buyer");
        require(fundedAt != 0, "not funded");
        require(!settled, "already settled");
        require(block.timestamp >= fundedAt + REFUND_AFTER, "too early");
        settled = true;
        owed[buyer] += AMOUNT;
    }
`,
    }),
  sim: d => {
    const B = books(d, [d.buyer, d.seller]),
      { S, F } = B,
      A = BigInt(d.amount),
      end = () => S.at + seconds(d.refundAfter);
    Object.assign(S, { at: null, settled: false, bad: 0, how: '' });
    const loss = () => (d.heat ? Math.min(S.bad * d.heat.rate, d.heat.max) : 0);
    F.fund = w =>
      w !== d.buyer
        ? no('only the buyer')
        : S.at !== null
          ? no('already funded')
          : ((S.at = S.now), B.take(w, A), yes(`${up(w)} put in ${$(A)}.`));
    F.onReport = (w, what, v) => {
      if (w !== 'Chainlink') return no('only Chainlink');
      if (S.at === null) return no('not funded');
      if (S.settled) return no('already settled');
      if (S.now >= end()) return no('too late');
      const heat = d.heat && what === 2;
      if (heat) {
        if (v < 0 || v < S.bad) return no("the count can't go down");
        S.bad = v;
        return yes(`The sensor has counted ${v} bad hour${v === 1 ? '' : 's'}. That takes off ${pct(loss())}.`, {
          if: { 'what == 2': true },
          stop: true,
        });
      }
      if (what !== 1) return no('unknown report');
      S.settled = true;
      const cut = (A * BigInt(loss())) / 10000n;
      B.owe(d.buyer, cut);
      B.owe(d.seller, A - cut);
      S.how = `Delivered. ${cents2(A - cut)} for ${low(d.seller)}${cut ? `, ${cents2(cut)} back to ${low(d.buyer)}` : ''}.`;
      return yes(S.how, { if: { 'what == 2': false } });
    };
    F.refund = w =>
      w !== d.buyer
        ? no('only the buyer')
        : S.at === null
          ? no('not funded')
          : S.settled
            ? no('already settled')
            : S.now < end()
              ? no('too early')
              : ((S.settled = true),
                (S.how = 'It never arrived. Refunded.'),
                B.owe(w, A),
                yes(`It never arrived, so ${$(A)} goes back to ${low(w)}.`));
    B.moves = () => [
      { who: d.buyer, label: `Put in ${$(A)}`, fn: 'fund' },
      { who: d.buyer, label: 'Take the refund', fn: 'refund' },
      B.out(d.buyer),
      B.out(d.seller),
      { who: d.seller, label: 'Say it arrived, without Chainlink', fn: 'onReport', args: [1, 0] },
    ];
    B.facts = [
      { label: 'It arrived', args: [1, 0], lie: 0, quiet: true },
      ...(d.heat
        ? [1, 4, 24].map(n => ({
            label: `${n} more hour${n > 1 ? 's' : ''} ${d.heat.op} ${d.heat.at}°`,
            args: [2, S.bad + n],
            more: n,
            lie: S.bad,
          }))
        : []),
    ];
    B.refresh = () => {
      B.facts.forEach(f => {
        if (f.more) {
          f.args = [2, S.bad + f.more];
          f.lie = S.bad;
        }
      });
    };
    B.tell = a => (a[0] === 1 ? 'arrived' : `${a[1]} bad hour${a[1] === 1 ? '' : 's'}`);
    B.views = () => [['settled', [], S.settled], ...(d.heat ? [['badHours', [], BigInt(S.bad)]] : [])];
    B.lines = () => [
      S.how || (S.at === null ? 'Waiting for the money.' : 'Waiting for the delivery.'),
      ...(d.heat ? [`Bad hours so far: ${S.bad}, minus ${pct(loss())}`] : []),
    ];
    B.flow = [
      ['Money goes in', $(A), 'fund'],
      ...(d.heat ? [['The sensor counts', `hours ${d.heat.op} ${d.heat.at}°`, r => r.stop && 'onReport']] : []),
      ['Chainlink reports', 'it arrived', r => !r.stop && 'onReport'],
      [
        `${up(d.seller)} ${d.seller === 'You' ? 'get' : 'gets'} paid`,
        d.heat ? 'minus any spoilage' : 'in full',
        r => !r.stop && 'onReport',
      ],
    ];
    B.side = [['It never comes', `${low(d.buyer)} ${s_(d.buyer, 'get')} a refund`, 'refund']];
    B.jumps = [...HOURS, skip(d.refundAfter)];
    return B;
  },
  random: r => {
    const buyer = r.pick(['the shop', 'You']),
      rate = r.int(1, 4000);
    return {
      buyer,
      seller: 'Ana',
      amount: r.cash(),
      ...(r.f() < 0.7
        ? { heat: { op: r.pick(['above', 'below']), at: r.int(-30, 40), rate, max: r.int(rate, 10000) } }
        : {}),
      refundTo: buyer,
      refundAfter: r.days(20),
    };
  },
};

const priced = {
  id: 'priced',
  cat: 'Paid in ETH, priced in dollars',
  oracle: 'price',
  says: {
    who: {
      type: 'pay',
      re: `${N} pays? ${N} ${M} in ETH when ([a-z][^.;$%]{2,90})`,
      read: m => ({ payer: who(m[1]), payee: who(m[2]), amount: usd(m[3]), when: m[4].trim() }),
    },
    ok: { type: 'approver', re: `${N} approves?`, read: m => ({ approver: who(m[1]) }) },
    leaves: {
      re: `${N} leaves? ${M}`,
      read: m => ({ left: who(m[1]), deposit: eth(m[2]) }),
      ask: d => [
        `How much ETH does ${low(d.payer)} lock up? Leave some extra in case the price of ETH falls.`,
        [`${up(d.payer)} ${s_(d.payer, 'leave')} 1 ETH`, `${up(d.payer)} ${s_(d.payer, 'leave')} 2 ETH`],
      ],
    },
    back: {
      type: 'refund',
      re: `Refund ${N} after ${D}`,
      read: m => ({ refundTo: who(m[1]), refundAfter: dur(m[2]) }),
      ask: d => [
        'What if it’s never approved?',
        [`Refund ${low(d.payer)} after 30 days`, `Refund ${low(d.payer)} after 90 days`],
      ],
    },
  },
  check: d => {
    d.approver ??= d.payer;
    return [
      same(d.payer, d.payee) && 'The payer and the person being paid are the same.',
      d.left.toLowerCase() !== d.payer.toLowerCase() && 'The payer has to be the one who leaves the ETH.',
      d.refundTo.toLowerCase() !== d.payer.toLowerCase() &&
        `A refund goes back to whoever paid, which is ${low(d.payer)}.`,
      seconds(d.refundAfter) < 1 && 'The refund date has to be later.',
    ].filter(Boolean);
  },
  notes: () => [
    'If ETH falls so far that the deposit can’t cover the price, the whole deposit is paid and the rest stays unpaid.',
  ],
  restate: d =>
    `${up(d.payer)} ${s_(d.payer, 'pay')} ${low(d.payee)} ${$(d.amount)} in ETH when ${d.when}. ${up(d.approver)} ${s_(d.approver, 'approve')}. ${up(d.payer)} ${s_(d.payer, 'leave')} ${E(d.deposit)}. Refund ${low(d.payer)} after ${say(d.refundAfter)}.`,
  code: (d, h) =>
    contract('PricedPayment', d, {
      ...h,
      uses: 'price owedEth',
      consts: [money('DOLLARS', d.amount), ['DEPOSIT', d.deposit, E(d.deposit)], sec('REFUND_AFTER', d.refundAfter)],
      people: [
        ['payer', d.payer],
        ['payee', d.payee],
        ['approver', d.approver],
      ],
      vars: `
    uint256 public fundedAt;
    bool public settled;
    uint256 public unpaid; // dollars the deposit couldn't cover
`,
      body: `
    // The deposit is a fixed amount of ETH. What it's worth keeps changing.
    function fund() external payable {
        require(msg.sender == payer, "only payer");
        require(fundedAt == 0, "already funded");
        require(msg.value == DEPOSIT, "wrong amount");
        fundedAt = block.timestamp;
    }

    // When: ${h.clean(d.when)}
    function approve() external {
        require(msg.sender == approver, "only approver");
        require(fundedAt != 0, "not funded");
        require(!settled, "already settled");
        require(block.timestamp < fundedAt + REFUND_AFTER, "too late");
        uint256 price = _price();
        uint256 needed = (DOLLARS * 1e20) / price; // dollars have 6 decimals, the price 8 and ETH 18
        uint256 paid = needed < DEPOSIT ? needed : DEPOSIT;
        settled = true;
        if (needed > DEPOSIT) unpaid = DOLLARS - (DEPOSIT * price) / 1e20;
        owedEth[payee] += paid;
        owedEth[payer] += DEPOSIT - paid;
    }

    function refund() external {
        require(msg.sender == payer, "only payer");
        require(fundedAt != 0, "not funded");
        require(!settled, "already settled");
        require(block.timestamp >= fundedAt + REFUND_AFTER, "too early");
        settled = true;
        owedEth[payer] += DEPOSIT;
    }
`,
    }),
  sim: d => {
    const B = books(d, [...new Set([d.payer, d.payee, d.approver])]),
      { S, F } = B,
      A = BigInt(d.amount),
      X = BigInt(d.deposit),
      end = () => S.at + seconds(d.refundAfter);
    Object.assign(S, { at: null, settled: false, unpaid: 0n, how: '' });
    F.fund = (w, v) =>
      w !== d.payer
        ? no('only payer')
        : S.at !== null
          ? no('already funded')
          : v !== X
            ? no('wrong amount')
            : ((S.at = S.now), B.takeEth(w, X), yes(`${up(w)} locked up ${E(X)}.`));
    F.approve = w => {
      if (w !== d.approver) return no('only approver');
      if (S.at === null) return no('not funded');
      if (S.settled) return no('already settled');
      if (S.now >= end()) return no('too late');
      const bad = B.price();
      if (bad) return no(bad);
      const need = (A * ONE) / S.price,
        paid = min(need, X);
      S.settled = true;
      if (need > X) S.unpaid = A - (X * S.price) / ONE;
      B.oweEth(d.payee, paid);
      B.oweEth(d.payer, X - paid);
      S.how = `Paid ${about(paid)} at ${cents2(S.price / 100n)} for each ETH.${S.unpaid ? ` The deposit fell ${cents2(S.unpaid)} short.` : ''}`;
      return yes(S.how, { if: { 'needed > DEPOSIT': need > X } });
    };
    F.refund = w =>
      w !== d.payer
        ? no('only payer')
        : S.at === null
          ? no('not funded')
          : S.settled
            ? no('already settled')
            : S.now < end()
              ? no('too early')
              : ((S.settled = true), (S.how = 'Refunded.'), B.oweEth(w, X), yes(`${E(X)} goes back to ${low(w)}.`));
    B.moves = () => [
      { who: d.payer, label: `Lock up ${E(X)}`, fn: 'fund', value: X },
      { who: d.approver, label: `Approve: ${d.when}`, fn: 'approve' },
      { who: d.payer, label: 'Take the refund', fn: 'refund' },
      B.out(d.payer),
      B.out(d.payee),
      { who: 'A stranger', label: 'Try to approve it', fn: 'approve' },
    ];
    B.views = () => [
      ['settled', [], S.settled],
      ['unpaid', [], S.unpaid],
    ];
    B.lines = () => [
      S.how ||
        (S.at === null
          ? 'Waiting for the ETH.'
          : `Worth ${S.price ? cents2((X * S.price) / ONE) : '?'} now. ${cents2(A)} is owed when it’s approved.`),
    ];
    B.flow = [
      ['ETH goes in', E(X), 'fund'],
      [`${up(d.approver)} ${s_(d.approver, 'approve')}`, d.when, 'approve'],
      ['Chainlink gives the price', 'dollars for each ETH', 'approve'],
      [`${up(d.payee)} ${s_(d.payee, 'get')} ${$(A)} worth`, 'the rest goes back', 'approve'],
    ];
    B.side = [['Refund date passes', `${low(d.payer)} ${s_(d.payer, 'take')} it all back`, 'refund']];
    B.jumps = [...HOURS, skip(d.refundAfter)];
    return B;
  },
  random: r => {
    const payer = r.pick(['Ben', 'You']);
    return {
      payer,
      payee: 'Ana',
      amount: r.cash(),
      when: r.pick(['the site is live', 'the logo is done']),
      approver: r.pick([payer, 'Cara', 'Ana']),
      left: payer,
      deposit: r.coins(),
      refundTo: payer,
      refundAfter: r.days(20),
    };
  },
};

const loan = {
  id: 'loan',
  cat: 'Lending',
  oracle: 'price',
  says: {
    who: {
      type: 'pay',
      re: `${N} borrows? ${M} from ${N} and leaves? ${M}`,
      read: m => ({ borrower: who(m[1]), amount: usd(m[2]), lender: who(m[3]), deposit: eth(m[4]) }),
    },
    back: {
      type: 'refund',
      re: `${N} pays? back ${M} within ${D}`,
      read: m => ({ payer: who(m[1]), owes: usd(m[2]), within: dur(m[3]) }),
      ask: d => [
        'How much has to be paid back, and by when?',
        [
          `${up(d.borrower)} ${s_(d.borrower, 'pay')} back ${$((BigInt(d.amount) * 105n) / 100n)} within 30 days`,
          `${up(d.borrower)} ${s_(d.borrower, 'pay')} back ${$((BigInt(d.amount) * 110n) / 100n)} within 90 days`,
        ],
      ],
    },
    low: {
      type: 'cancel',
      re: `${N} can take the ETH if it(?:’s| is) worth less than ${M}`,
      read: m => ({ taker: who(m[1]), floor: usd(m[2]) }),
      ask: d => [
        'If ETH falls, when can the lender step in?',
        [`${up(d.lender)} can take the ETH if it’s worth less than ${$((BigInt(d.owes || d.amount) * 12n) / 10n)}`],
      ],
    },
  },
  check: d =>
    [
      same(d.borrower, d.lender) && 'The borrower and the lender are the same.',
      d.payer.toLowerCase() !== d.borrower.toLowerCase() && 'The borrower has to be the one who pays back.',
      d.taker.toLowerCase() !== d.lender.toLowerCase() && 'Only the lender can take the ETH.',
      BigInt(d.owes) < BigInt(d.amount) && 'The amount paid back can’t be less than the loan.',
      seconds(d.within) < 1 && 'The loan has to last some time.',
      BigInt(d.floor) < BigInt(d.owes) &&
        `The lender should be able to step in while the ETH still covers the debt, so that number has to be at least ${$(d.owes)}.`,
    ].filter(Boolean),
  notes: () => [
    'The lender only gets what’s owed, at Chainlink’s price. Anything left over goes back to the borrower.',
  ],
  restate: d =>
    `${up(d.borrower)} ${s_(d.borrower, 'borrow')} ${$(d.amount)} from ${low(d.lender)} and ${s_(d.borrower, 'leave')} ${E(d.deposit)}. ${up(d.borrower)} ${s_(d.borrower, 'pay')} back ${$(d.owes)} within ${say(d.within)}. ${up(d.lender)} can take the ETH if it’s worth less than ${$(d.floor)}.`,
  code: (d, h) =>
    contract('Loan', d, {
      ...h,
      uses: 'usd price owed owedEth',
      consts: [
        money('AMOUNT', d.amount),
        money('OWES', d.owes),
        ['DEPOSIT', d.deposit, E(d.deposit)],
        money('FLOOR', d.floor),
        sec('WITHIN', d.within),
      ],
      people: [
        ['borrower', d.borrower],
        ['lender', d.lender],
      ],
      vars: `
    bool public deposited;
    uint256 public lentAt;
    bool public closed;
`,
      body: `
    function deposit() external payable {
        require(msg.sender == borrower, "only the borrower");
        require(!deposited, "already funded");
        require(msg.value == DEPOSIT, "wrong amount");
        deposited = true;
    }

    function lend() external {
        require(msg.sender == lender, "only the lender");
        require(deposited && !closed, "no deposit yet");
        require(lentAt == 0, "already lent");
        lentAt = block.timestamp;
        owed[borrower] += AMOUNT;
        _take(AMOUNT);
    }

    // The borrower can change their mind until the money arrives.
    function cancel() external {
        require(msg.sender == borrower, "only the borrower");
        require(deposited && !closed && lentAt == 0, "nothing to cancel");
        closed = true;
        owedEth[borrower] += DEPOSIT;
    }

    // Paying back works even when it's late, as long as the lender hasn't stepped in.
    function repay() external {
        require(msg.sender == borrower, "only the borrower");
        require(lentAt != 0, "not lent yet");
        require(!closed, "loan is over");
        closed = true;
        owed[lender] += OWES;
        owedEth[borrower] += DEPOSIT;
        _take(OWES);
    }

    // The lender steps in when the loan is late or the ETH is worth too little.
    function takeDeposit() external {
        require(msg.sender == lender, "only the lender");
        require(lentAt != 0, "not lent yet");
        require(!closed, "loan is over");
        uint256 price = _price();
        bool late = block.timestamp >= lentAt + WITHIN;
        require(late || (DEPOSIT * price) / 1e20 < FLOOR, "the loan is healthy");
        uint256 needed = (OWES * 1e20) / price; // dollars have 6 decimals, the price 8 and ETH 18
        uint256 taken = needed < DEPOSIT ? needed : DEPOSIT;
        closed = true;
        owedEth[lender] += taken;
        owedEth[borrower] += DEPOSIT - taken;
    }
`,
    }),
  sim: d => {
    const B = books(d, [d.borrower, d.lender]),
      { S, F } = B,
      A = BigInt(d.amount),
      O = BigInt(d.owes),
      X = BigInt(d.deposit),
      L = BigInt(d.floor),
      due = () => S.lent + seconds(d.within),
      worth = () => (X * S.price) / ONE;
    Object.assign(S, { dep: false, lent: null, closed: false, how: '' });
    F.deposit = (w, v) =>
      w !== d.borrower
        ? no('only the borrower')
        : S.dep
          ? no('already funded')
          : v !== X
            ? no('wrong amount')
            : ((S.dep = true), B.takeEth(w, X), yes(`${up(w)} locked up ${E(X)}.`));
    F.lend = w =>
      w !== d.lender
        ? no('only the lender')
        : !S.dep || S.closed
          ? no('no deposit yet')
          : S.lent !== null
            ? no('already lent')
            : ((S.lent = S.now),
              B.take(w, A),
              B.owe(d.borrower, A),
              yes(`${up(w)} lent ${$(A)}. It’s ready for ${low(d.borrower)}.`));
    F.cancel = w =>
      w !== d.borrower
        ? no('only the borrower')
        : !S.dep || S.closed || S.lent !== null
          ? no('nothing to cancel')
          : ((S.closed = true), (S.how = 'Cancelled.'), B.oweEth(w, X), yes(`${up(w)} called it off.`));
    F.repay = w =>
      w !== d.borrower
        ? no('only the borrower')
        : S.lent === null
          ? no('not lent yet')
          : S.closed
            ? no('loan is over')
            : ((S.closed = true),
              (S.how = 'Paid back.'),
              B.take(w, O),
              B.owe(d.lender, O),
              B.oweEth(w, X),
              yes(`${up(w)} paid back ${$(O)}, so the ETH is ${w === 'You' ? 'yours' : 'theirs'} again.`));
    F.takeDeposit = w => {
      if (w !== d.lender) return no('only the lender');
      if (S.lent === null) return no('not lent yet');
      if (S.closed) return no('loan is over');
      const bad = B.price();
      if (bad) return no(bad);
      if (S.now < due() && worth() >= L) return no('the loan is healthy');
      const need = (O * ONE) / S.price,
        t = min(need, X);
      S.closed = true;
      B.oweEth(w, t);
      B.oweEth(d.borrower, X - t);
      S.how = `${up(w)} took ${about(t)}.${X - t ? ` ${about(X - t)} went back to ${low(d.borrower)}.` : need > X ? ' It wasn’t enough to cover the debt.' : ''}`;
      return yes(S.how);
    };
    B.moves = () => [
      { who: d.borrower, label: `Lock up ${E(X)}`, fn: 'deposit', value: X },
      { who: d.lender, label: `Lend ${$(A)}`, fn: 'lend' },
      { who: d.borrower, label: `Pay back ${$(O)}`, fn: 'repay' },
      { who: d.borrower, label: 'Call it off', fn: 'cancel' },
      { who: d.lender, label: 'Take the ETH', fn: 'takeDeposit' },
      B.out(d.borrower),
      B.out(d.lender),
      { who: 'A stranger', label: 'Try to take the ETH', fn: 'takeDeposit' },
    ];
    B.views = () => [
      ['deposited', [], S.dep],
      ['closed', [], S.closed],
    ];
    B.lines = () => [
      S.how ||
        (!S.dep
          ? 'Waiting for the ETH.'
          : S.lent === null
            ? 'Waiting for the loan.'
            : `Due on day ${Math.ceil(due() / 86400)}`),
      ...(S.dep && !S.closed && S.price
        ? [`The ETH is worth ${cents2(worth())}. The lender can step in below ${$(L)}.`]
        : []),
    ];
    B.flow = [
      ['ETH goes in', E(X), 'deposit'],
      [`${up(d.lender)} ${s_(d.lender, 'lend')}`, $(A), 'lend'],
      ['Chainlink watches the price', `it has to stay above ${$(L)}`, r => r.ok !== undefined && 'takeDeposit'],
      ['Paid back', `${$(O)}, and the ETH comes back`, 'repay'],
    ];
    B.side = [
      ['Late, or ETH falls', `${low(d.lender)} ${s_(d.lender, 'take')} what’s owed`, 'takeDeposit'],
      ['No loan arrives', `${low(d.borrower)} ${s_(d.borrower, 'cancel')}`, 'cancel'],
    ];
    B.jumps = [...HOURS, skip(d.within)];
    return B;
  },
  random: r => {
    const borrower = r.pick(['Ben', 'You']),
      amount = r.cash(),
      owes = String((BigInt(amount) * BigInt(r.int(100, 130))) / 100n);
    return {
      borrower,
      amount,
      lender: 'Ana',
      deposit: r.coins(),
      payer: borrower,
      owes,
      within: r.days(20),
      taker: 'Ana',
      floor: String((BigInt(owes) * BigInt(r.int(100, 180))) / 100n),
    };
  },
};

const pool = {
  id: 'pool',
  cat: 'Swaps',
  says: {
    who: {
      type: 'pay',
      re: `${N} opens? a pool with ${M} and ${M}`,
      read: m => ({ owner: who(m[1]), coins: eth(m[2]), dollars: usd(m[3]) }),
    },
    fee: {
      type: 'time',
      re: `Each trade pays ${PCT}`,
      read: m => ({ fee: bps(m[1]) }),
      ask: () => ['What does each trade pay?', ['Each trade pays 0.3%', 'Each trade pays 1%']],
    },
  },
  check: d =>
    [d.fee > 1000 && 'The fee can be up to 10%.', d.fee < 1 && 'The fee has to be at least 0.01%.'].filter(Boolean),
  notes: () => ['Nobody sets the price in a pool. It moves by itself with every trade, so it doesn’t need Chainlink.'],
  restate: d =>
    `${up(d.owner)} ${s_(d.owner, 'open')} a pool with ${E(d.coins)} and ${$(d.dollars)}. Each trade pays ${pct(d.fee)}.`,
  code: (d, h) =>
    contract('Pool', d, {
      ...h,
      uses: 'usd eth',
      consts: [
        ['START_ETH', d.coins, E(d.coins)],
        money('START_DOLLARS', d.dollars),
        ['FEE', d.fee, pct(d.fee) + ', in hundredths of a percent'],
      ],
      people: [['owner', d.owner]],
      vars: `
    uint256 public coins; // ETH in the pool
    uint256 public dollars; // dollars in the pool
    bool public opened;
`,
      body: `
    function open() external payable {
        require(msg.sender == owner, "only the owner");
        require(!opened, "already open");
        require(msg.value == START_ETH, "wrong amount");
        opened = true;
        coins = START_ETH;
        dollars = START_DOLLARS;
        _take(START_DOLLARS);
    }

    // The two sides multiplied together never go down. That rule alone sets the price.
    function quote(uint256 sent, uint256 from, uint256 to) public pure returns (uint256) {
        uint256 counted = sent * (10000 - FEE);
        return (counted * to) / (from * 10000 + counted);
    }

    // The buyer says the least they'll accept. If someone else's trade moves the price past that, nothing happens.
    function buyEth(uint256 pay, uint256 least) external {
        require(coins > 0, "not open");
        require(pay > 0, "nothing sent");
        uint256 bought = quote(pay, dollars, coins);
        require(bought >= least && bought > 0, "price moved");
        dollars += pay;
        coins -= bought;
        _take(pay);
        _sendEth(msg.sender, bought);
    }

    function sellEth(uint256 least) external payable {
        require(coins > 0, "not open");
        require(msg.value > 0, "nothing sent");
        uint256 got = quote(msg.value, coins, dollars);
        require(got >= least && got > 0, "price moved");
        coins += msg.value;
        dollars -= got;
        _send(msg.sender, got);
    }

    function close() external {
        require(msg.sender == owner, "only the owner");
        require(coins > 0, "not open");
        uint256 allCoins = coins;
        uint256 allDollars = dollars;
        coins = 0;
        dollars = 0;
        _send(owner, allDollars);
        _sendEth(owner, allCoins);
    }
`,
    }),
  sim: d => {
    const B = books(d, [d.owner, 'Ben', 'Cara']),
      { S, F } = B,
      X = BigInt(d.coins),
      Y = BigInt(d.dollars),
      q = (sent, a, b) => {
        const c = sent * BigInt(10000 - d.fee);
        return (c * b) / (a * 10000n + c);
      };
    Object.assign(S, { c: 0n, d: 0n, opened: false });
    const px = () => (S.d * ONE) / S.c / 100n;
    F.open = (w, v) =>
      w !== d.owner
        ? no('only the owner')
        : S.opened
          ? no('already open')
          : v !== X
            ? no('wrong amount')
            : ((S.opened = true),
              (S.c = X),
              (S.d = Y),
              B.takeEth(w, X),
              B.take(w, Y),
              yes(`${up(w)} opened the pool at ${cents2(px())} for each ETH.`));
    F.buyEth = (w, pay, least) => {
      if (S.c === 0n) return no('not open');
      if (pay === 0n) return no('nothing sent');
      const x = q(pay, S.d, S.c);
      if (x < least || x === 0n) return no('price moved');
      S.d += pay;
      S.c -= x;
      B.take(w, pay);
      B.payEth(w, x);
      return yes(`${up(w)} bought ${about(x)} for ${cents2(pay)}. The price is now ${cents2(px())}.`);
    };
    F.sellEth = (w, least, v) => {
      if (S.c === 0n) return no('not open');
      if (v === 0n) return no('nothing sent');
      const x = q(v, S.c, S.d);
      if (x < least || x === 0n) return no('price moved');
      S.c += v;
      S.d -= x;
      B.takeEth(w, v);
      B.pay(w, x);
      return yes(`${up(w)} sold ${about(v)} for ${cents2(x)}. The price is now ${cents2(px())}.`);
    };
    F.close = w => {
      if (w !== d.owner) return no('only the owner');
      if (S.c === 0n) return no('not open');
      const c = S.c,
        y = S.d;
      S.c = S.d = 0n;
      B.pay(w, y);
      B.payEth(w, c);
      return yes(`${up(w)} closed the pool with ${about(c)} and ${cents2(y)}.`);
    };
    const small = Y / 100n || 1n,
      big = Y / 5n || 1n,
      sell = X / 20n || 1n;
    B.moves = () => [
      { who: d.owner, label: 'Open the pool', fn: 'open', value: X },
      { who: 'Ben', label: `Buy ${cents2(small)} of ETH`, fn: 'buyEth', args: [small, 0n] },
      { who: 'Ben', label: `Buy ${cents2(big)} of ETH`, fn: 'buyEth', args: [big, 0n] },
      { who: 'Cara', label: `Sell ${about(sell)}`, fn: 'sellEth', args: [0n], value: sell },
      {
        who: 'Cara',
        label: `Buy ${cents2(small)}, but only at the starting price`,
        fn: 'buyEth',
        args: [small, (small * X * BigInt(10000 - d.fee) * 98n) / (Y * 1000000n)],
      },
      { who: d.owner, label: 'Close the pool', fn: 'close' },
    ];
    B.views = () => [
      ['coins', [], S.c],
      ['dollars', [], S.d],
    ];
    B.lines = () =>
      S.c
        ? [`${about(S.c)} and ${cents2(S.d)}`, `Price now: ${cents2(px())} for each ETH`]
        : [S.opened ? 'Closed.' : 'Not open yet.'];
    B.flow = [
      ['The pool opens', 'with ETH and dollars', 'open'],
      ['Someone trades', 'one side goes in', ['buyEth', 'sellEth']],
      ['The price moves', 'by a fixed formula', ['buyEth', 'sellEth']],
      ['They get the other side', 'in the same moment', ['buyEth', 'sellEth']],
    ];
    B.side = [[`${up(d.owner)} ${s_(d.owner, 'close')}`, 'and keeps the fees', 'close']];
    B.jumps = [];
    return B;
  },
  random: r => ({ owner: r.pick(['Ana', 'You']), coins: r.coins(), dollars: r.cash(), fee: r.int(1, 1000) }),
};

const tickets = {
  id: 'tickets',
  cat: 'Tickets and collectibles',
  says: {
    who: {
      type: 'pay',
      re: `${N} sells? ${INT} tickets? called ${TITLE} for ${M} each`,
      read: m => ({ seller: who(m[1]), count: int(m[2]), title: m[3].trim(), price: usd(m[4]) }),
    },
    cut: { type: 'step', re: `${N} gets? ${PCT} of every resale`, read: m => ({ maker: who(m[1]), cut: bps(m[2]) }) },
    cap: { type: 'cancel', re: `Nobody can resell for more than ${M}`, read: m => ({ cap: usd(m[1]) }) },
  },
  check: d =>
    [
      (d.count < 1 || d.count > 1000000) && 'There can be between 1 and 1,000,000 tickets.',
      'cut' in d && (d.cut < 1 || d.cut > 5000) && 'The resale cut has to be between 0.01% and 50%.',
    ].filter(Boolean),
  notes: d =>
    [
      'Tickets can only change hands through this contract. That’s what makes the resale rules stick, and it also means other marketplaces won’t list them.',
      !('cap' in d) && 'You didn’t limit resale prices, so people can ask for anything.',
    ].filter(Boolean),
  restate: d =>
    `${up(d.seller)} ${s_(d.seller, 'sell')} ${whole(d.count)} ticket${d.count === 1 ? '' : 's'} called ${d.title} for ${$(d.price)} each.${'cut' in d ? ` ${up(d.maker)} ${s_(d.maker, 'get')} ${pct(d.cut)} of every resale.` : ''}${'cap' in d ? ` Nobody can resell for more than ${$(d.cap)}.` : ''}`,
  code: (d, h) => {
    const c = 'cut' in d,
      k = 'cap' in d;
    return contract('Tickets', d, {
      ...h,
      uses: 'usd owed',
      consts: [
        ['name', `"${h.clean(d.title)}"`, '', 'string'],
        ['COUNT', d.count, ''],
        money('PRICE', d.price),
        ...(c ? [['CUT', d.cut, pct(d.cut) + ' of every resale, in hundredths of a percent']] : []),
        ...(k ? [money('MOST', d.cap)] : []),
      ],
      people: [['seller', d.seller], ...(c ? [['maker', d.maker]] : [])],
      vars: `
    uint256 public sold;
    mapping(uint256 => address) public ownerOf; // each ticket has its own number and its own owner
    mapping(address => uint256) public balanceOf;
    mapping(uint256 => uint256) public asking; // zero means it isn't for sale

    event Transfer(address indexed from, address indexed to, uint256 indexed id);
`,
      body: `
    function buy() external {
        require(sold < COUNT, "sold out");
        sold++;
        _move(address(0), msg.sender, sold);
        owed[seller] += PRICE;
        _take(PRICE);
    }

    // Put a ticket up for resale. A price of zero takes it down.
    function resell(uint256 id, uint256 price) external {
        require(ownerOf[id] == msg.sender, "not your ticket");
        require(price < 1e30${k ? ' && price <= MOST' : ''}, "price is too high");
        asking[id] = price;
    }

    // The buyer repeats the price, so the seller can't raise it at the last second.
    function buyResale(uint256 id, uint256 price) external {
        require(asking[id] != 0, "not for sale");
        require(asking[id] == price, "price changed");
        address from = ownerOf[id];
        require(from != msg.sender, "already yours");
        asking[id] = 0;
        _move(from, msg.sender, id);
${
  c
    ? `        uint256 share = (price * CUT) / 10000;
        owed[maker] += share;
        owed[from] += price - share;
`
    : '        owed[from] += price;\n'
}        _take(price);
    }

    function _move(address from, address to, uint256 id) private {
        if (from != address(0)) balanceOf[from]--;
        balanceOf[to]++;
        ownerOf[id] = to;
        emit Transfer(from, to, id);
    }
`,
    });
  },
  sim: d => {
    const B = books(d, [...new Set([d.seller, ...('cut' in d ? [d.maker] : []), 'Ben', 'Cara'])]),
      { S, F } = B,
      P = BigInt(d.price),
      top = 'cap' in d ? BigInt(d.cap) : P * 3n;
    Object.assign(S, { sold: 0, own: {}, ask: {} });
    F.buy = w => {
      if (S.sold >= d.count) return no('sold out');
      S.own[++S.sold] = w;
      B.take(w, P);
      B.owe(d.seller, P);
      return yes(`${up(w)} bought ticket ${S.sold} for ${$(P)}.`);
    };
    F.resell = (w, id, p) => {
      if (S.own[id] !== w) return no('not your ticket');
      if (p >= 10n ** 30n || ('cap' in d && p > BigInt(d.cap))) return no('price is too high');
      S.ask[id] = p;
      return yes(p ? `${up(w)} put ticket ${id} up for ${cents2(p)}.` : `${up(w)} took ticket ${id} off sale.`);
    };
    F.buyResale = (w, id, p) => {
      if (!S.ask[id]) return no('not for sale');
      if (S.ask[id] !== p) return no('price changed');
      const f = S.own[id];
      if (f === w) return no('already yours');
      S.ask[id] = 0n;
      S.own[id] = w;
      const cut = 'cut' in d ? (p * BigInt(d.cut)) / 10000n : 0n;
      if (cut) B.owe(d.maker, cut);
      B.take(w, p);
      B.owe(f, p - cut);
      return yes(
        `${up(w)} bought ticket ${id} from ${low(f)} for ${cents2(p)}.${'cut' in d ? ` ${cents2(cut)} of that went to ${low(d.maker)}.` : ''}`,
      );
    };
    const mine = w =>
        Object.keys(S.own)
          .filter(i => S.own[i] === w)
          .map(Number),
      offer = w =>
        Object.keys(S.ask)
          .filter(i => S.ask[i] && S.own[i] !== w)
          .map(Number);
    B.moves = () => [
      ...['Ben', 'Cara'].flatMap(w => {
        const t = mine(w).at(-1),
          o = offer(w)[0];
        return [
          { who: w, label: `Buy a ticket for ${$(P)}`, fn: 'buy' },
          ...(t
            ? [
                { who: w, label: `Resell ticket ${t} for ${cents2(top)}`, fn: 'resell', args: [t, top] },
                { who: w, label: `Resell ticket ${t} for ${cents2(top * 5n)}`, fn: 'resell', args: [t, top * 5n] },
              ]
            : []),
          ...(o
            ? [{ who: w, label: `Buy ticket ${o} for ${cents2(S.ask[o])}`, fn: 'buyResale', args: [o, S.ask[o]] }]
            : []),
          B.out(w),
        ];
      }),
      B.out(d.seller),
      ...('cut' in d && d.maker !== d.seller ? [B.out(d.maker)] : []),
      { who: 'A stranger', label: 'Try to sell ticket 1', fn: 'resell', args: [1, P] },
    ];
    B.views = () => [
      ['sold', [], BigInt(S.sold)],
      ...Object.keys(S.own).flatMap(i => [
        ['ownerOf', [BigInt(i)], { who: S.own[i] }],
        ['asking', [BigInt(i)], S.ask[i] || 0n],
      ]),
      ...['Ben', 'Cara'].map(w => ['balanceOf', [{ who: w }], BigInt(mine(w).length)]),
    ];
    B.lines = () => [
      `${whole(S.sold)} of ${whole(d.count)} sold`,
      ...Object.keys(S.own)
        .slice(-5)
        .map(i => `Ticket ${i}: ${low(S.own[i])}${S.ask[i] ? `, for sale at ${cents2(S.ask[i])}` : ''}`),
    ];
    B.flow = [
      ['Someone buys', $(P), 'buy'],
      ['They put it up for resale', 'cap' in d ? `${$(d.cap)} at most` : 'at any price', 'resell'],
      ['Someone else buys it', 'through the contract', 'buyResale'],
      ...('cut' in d
        ? [[`${up(d.maker)} ${s_(d.maker, 'get')} ${pct(d.cut)}`, 'every time, by itself', 'buyResale']]
        : []),
    ];
    B.side = [];
    B.jumps = [];
    return B;
  },
  random: r => ({
    seller: r.pick(['Ana', 'You']),
    count: r.int(1, 6),
    title: r.pick(['Cow Night', 'Show 12', 'The Big One']),
    price: r.cash(),
    ...(r.f() < 0.7 ? { maker: r.pick(['Ana', 'the band']), cut: r.int(1, 5000) } : {}),
    ...(r.f() < 0.6 ? { cap: r.cash() } : {}),
  }),
};

const coin = {
  id: 'coin',
  cat: 'Coins and airdrops',
  says: {
    who: {
      type: 'pay',
      re: `Make ${INT} coins called ${TITLE} with the symbol ([A-Z]{2,8})`,
      read: m => ({ supply: int(m[1]), title: m[2].trim(), symbol: m[3] }),
    },
    drop: {
      type: 'step',
      re: `(${LIST}) can each claim ${INT} within ${D}`,
      read: m => ({ friends: names(m[1]), each: int(m[2]), within: dur(m[3]) }),
    },
    rest: {
      type: 'approver',
      re: `${N} gets? the (?:rest|coins)`,
      read: m => ({ owner: who(m[1]) }),
      ask: d => [
        d.friends ? 'Who gets the rest?' : 'Who gets the coins?',
        [`I get the ${d.friends ? 'rest' : 'coins'}`, `Ana gets the ${d.friends ? 'rest' : 'coins'}`],
      ],
    },
  },
  check: d =>
    [
      (d.supply < 1 || d.supply > 1e15) && 'There can be between 1 and 1,000,000,000,000,000 coins.',
      d.friends && d.friends.length > 20 && 'Up to 20 people can claim.',
      d.friends && same(...d.friends) && 'The same person is on the list twice.',
      d.friends &&
        d.each * d.friends.length > d.supply &&
        `That’s ${whole(d.each * d.friends.length)} coins to claim, and there are only ${whole(d.supply)}.`,
      d.friends && (d.each < 1 || seconds(d.within) < 1) && 'Each person needs something to claim, and time to do it.',
    ].filter(Boolean),
  notes: () => [
    'No more coins can ever be made, and nobody can freeze or take them. A coin has no value just because it exists, and selling one can break securities law.',
  ],
  restate: d =>
    `Make ${whole(d.supply)} coins called ${d.title} with the symbol ${d.symbol}.${d.friends ? ` ${up(list(d.friends))} can each claim ${whole(d.each)} within ${say(d.within)}.` : ''} ${up(d.owner)} ${s_(d.owner, 'get')} the ${d.friends ? 'rest' : 'coins'}.`,
  code: (d, h) => {
    const f = d.friends,
      pot = f ? BigInt(d.each) * BigInt(f.length) : 0n;
    return contract('Coin', d, {
      ...h,
      uses: '',
      consts: [
        ['name', `"${h.clean(d.title)}"`, '', 'string'],
        ['symbol', `"${d.symbol}"`, '', 'string'],
        ['decimals', 18, 'one coin splits into 10^18 pieces, the same as ETH', 'uint8'],
        ['totalSupply', `${d.supply} * 1e18`, ''],
        ...(f ? [['EACH', `${d.each} * 1e18`, ''], sec('WITHIN', d.within)] : []),
      ],
      people: [['owner', d.owner]],
      lists: f ? [['friends', f]] : [],
      vars: `
${f ? '    uint256 public immutable startedAt;\n    mapping(address => bool) public claimed;\n    bool public swept;\n' : ''}    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 amount);
    event Approval(address indexed from, address indexed spender, uint256 amount);
`,
      ctor: `${
        f
          ? `        startedAt = block.timestamp;
        balanceOf[address(this)] = ${pot} * 1e18;
        emit Transfer(address(0), address(this), ${pot} * 1e18);
`
          : ''
      }        balanceOf[owner_] += totalSupply${pot ? ` - ${pot} * 1e18` : ''};
        emit Transfer(address(0), owner_, totalSupply${pot ? ` - ${pot} * 1e18` : ''});
`,
      body: `
    function transfer(address to, uint256 amount) external returns (bool) {
        _move(msg.sender, to, amount);
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        require(allowance[from][msg.sender] >= amount, "not allowed that much");
        allowance[from][msg.sender] -= amount;
        _move(from, to, amount);
        return true;
    }
${
  f
    ? `
    // The airdrop. Everyone on the list can claim once.
    function claim() external {
        bool listed;
        for (uint256 i = 0; i < ${f.length}; i++) if (friends[i] == msg.sender) listed = true;
        require(listed, "not on the list");
        require(!claimed[msg.sender], "already claimed");
        require(block.timestamp < startedAt + WITHIN, "too late");
        claimed[msg.sender] = true;
        _move(address(this), msg.sender, EACH);
    }

    // Whatever nobody claimed goes to the owner.
    function sweep() external {
        require(msg.sender == owner, "only the owner");
        require(block.timestamp >= startedAt + WITHIN, "too early");
        require(!swept, "already swept");
        swept = true;
        _move(address(this), owner, balanceOf[address(this)]);
    }
`
    : ''
}
    function _move(address from, address to, uint256 amount) private {
        require(to != address(0), "bad address");
        require(balanceOf[from] >= amount, "not enough coins");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
    }
`,
    });
  },
  sim: d => {
    const f = d.friends || [],
      U = 10n ** 18n,
      C = 'The contract',
      B = books(d, [...new Set([d.owner, ...f, ...(f.length ? [] : ['Ben'])])]),
      { S, F } = B,
      EACH = BigInt(d.each || 0) * U,
      end = f.length ? seconds(d.within) : 0,
      c = x => `${whole(x / U)} ${d.symbol}`;
    Object.assign(S, { bal: {}, allow: {}, claimed: {}, swept: false });
    const add = (w, x) => {
      S.bal[w] = (S.bal[w] || 0n) + x;
    };
    add(C, EACH * BigInt(f.length));
    add(d.owner, BigInt(d.supply) * U - EACH * BigInt(f.length));
    S.coins = d.symbol;
    const mv = (a, b, x) => ((S.bal[a] || 0n) < x ? no('not enough coins') : (add(a, -x), add(b, x), null));
    F.transfer = (w, to, x) => mv(w, to.who, x) || yes(`${up(w)} sent ${c(x)} to ${low(to.who)}.`);
    F.approve = (w, to, x) => {
      S.allow[w + '|' + to.who] = x;
      return yes(`${up(w)} let ${low(to.who)} spend up to ${c(x)}.`);
    };
    F.transferFrom = (w, from, to, x) => {
      const k = from.who + '|' + w;
      if ((S.allow[k] || 0n) < x) return no('not allowed that much');
      const bad = mv(from.who, to.who, x);
      if (bad) return bad;
      S.allow[k] = (S.allow[k] || 0n) - x;
      return yes(`${up(w)} moved ${c(x)} from ${low(from.who)} to ${low(to.who)}.`);
    };
    if (f.length) {
      F.claim = w =>
        !f.includes(w)
          ? no('not on the list')
          : S.claimed[w]
            ? no('already claimed')
            : S.now >= end
              ? no('too late')
              : ((S.claimed[w] = true), mv(C, w, EACH), yes(`${up(w)} claimed ${c(EACH)}.`));
      F.sweep = w => {
        if (w !== d.owner) return no('only the owner');
        if (S.now < end) return no('too early');
        if (S.swept) return no('already swept');
        S.swept = true;
        const x = S.bal[C];
        mv(C, w, x);
        return yes(`${up(w)} took the ${c(x)} nobody claimed.`);
      };
    }
    delete F.withdraw;
    const other = B.people.find(p => p !== d.owner) || 'Ben',
      gift = BigInt(Math.max(1, Math.floor(d.supply / 100))) * U;
    B.moves = () => [
      { who: d.owner, label: `Send ${low(other)} ${c(gift)}`, fn: 'transfer', args: [{ who: other }, gift] },
      {
        who: d.owner,
        label: `Let ${low(other)} spend ${c(gift)} of ${own(d.owner)}s`,
        fn: 'approve',
        args: [{ who: other }, gift],
      },
      {
        who: other,
        label: `Spend ${c(gift)} of ${low(d.owner)}’s coins`.replace('you’s', 'your'),
        fn: 'transferFrom',
        args: [{ who: d.owner }, { who: other }, gift],
      },
      ...f.map(w => ({ who: w, label: `Claim ${c(EACH)}`, fn: 'claim' })),
      ...(f.length
        ? [
            { who: d.owner, label: 'Take what nobody claimed', fn: 'sweep' },
            { who: 'A stranger', label: 'Try to claim', fn: 'claim' },
          ]
        : [
            {
              who: 'A stranger',
              label: 'Try to send coins they don’t have',
              fn: 'transfer',
              args: [{ who: 'A stranger' }, U],
            },
          ]),
    ];
    B.views = () => [
      ...[...B.people, 'A stranger'].map(w => ['balanceOf', [{ who: w }], S.bal[w] || 0n]),
      ['totalSupply', [], BigInt(d.supply) * U],
      ...Object.entries(S.allow).map(([k, v]) => ['allowance', k.split('|').map(w => ({ who: w })), v]),
    ];
    B.lines = () => [
      `${whole(d.supply)} ${d.symbol} exist. There will never be more.`,
      ...(f.length
        ? [`${c(S.bal[C])} still to be claimed${S.now < end ? ` until day ${Math.ceil(end / 86400)}` : ''}`]
        : []),
    ];
    B.holds = w => c(S.bal[w] || 0n);
    B.flow = [
      ['The coins are made', 'once, all together', null],
      ...(f.length ? [['People on the list claim', c(EACH) + ' each', 'claim']] : []),
      ['Anyone can send them', 'the contract keeps the count', ['transfer', 'transferFrom', 'approve']],
    ];
    B.side = f.length ? [['Time runs out', `${low(d.owner)} ${s_(d.owner, 'get')} what’s left`, 'sweep']] : [];
    B.jumps = f.length ? [['1 day', 86400], skip(d.within)] : [];
    return B;
  },
  random: r => {
    const friends = ['Ben', 'Cara', 'Dev', 'the band'].slice(0, r.int(2, 4)),
      each = r.int(1, 1000);
    return {
      supply: each * 4 + r.int(0, 1000000),
      title: r.pick(['Cow Coin', 'Moo']),
      symbol: r.pick(['COW', 'MOO']),
      ...(r.f() < 0.7 ? { friends, each, within: r.days(20) } : {}),
      owner: r.pick(['Ana', 'You', 'Ben']),
    };
  },
};

const club = {
  id: 'club',
  cat: 'Group funds that vote',
  says: {
    who: { type: 'pay', re: `(${LIST}) pool (?:their|our) money`, read: m => ({ members: names(m[1]) }) },
    pass: {
      type: 'approver',
      re: `A payment passes when more than ${PCT} of the money says yes within ${D}`,
      read: m => ({ need: bps(m[1]), within: dur(m[2]) }),
      ask: () => [
        'How does a payment get approved?',
        [
          'A payment passes when more than 50% of the money says yes within 7 days',
          'A payment passes when more than 66% of the money says yes within 3 days',
        ],
      ],
    },
    leave: { type: 'refund', re: 'Anyone can leave with their share', read: () => ({ leave: true }) },
  },
  check: d =>
    [
      d.members.length > 20 && 'A group here can have up to 20 people.',
      same(...d.members) && 'The same person is in the group twice.',
      (d.need < 1 || d.need > 9999) && 'The vote has to need more than 0% and less than 100%.',
      seconds(d.within) < 1 && 'The vote has to last some time.',
    ].filter(Boolean),
  notes: d =>
    [
      'Votes count by money, not by person.',
      !d.leave && 'You didn’t say anyone can leave, so money only comes out through a vote.',
    ].filter(Boolean),
  restate: d =>
    `${up(list(d.members))} pool ${d.members.includes('You') ? 'our' : 'their'} money. A payment passes when more than ${pct(d.need)} of the money says yes within ${say(d.within)}.${d.leave ? ' Anyone can leave with their share.' : ''}`,
  code: (d, h) =>
    contract('GroupFund', d, {
      ...h,
      uses: 'usd owed',
      consts: [['NEED', d.need, `more than ${pct(d.need)}, in hundredths of a percent`], sec('WITHIN', d.within)],
      people: [],
      lists: [['members', d.members]],
      vars: `
    uint256 public pot; // dollars in the fund
    uint256 public totalShares;
    mapping(address => uint256) public shares;

    // One vote at a time.
    uint256 public round;
    bool public voting;
    uint256 public endsAt;
    address public payTo;
    uint256 public payAmount;
    uint256 public yesShares;
    mapping(uint256 => mapping(address => bool)) public voted; // round, member
`,
      body: `
    modifier member() {
        bool found;
        for (uint256 i = 0; i < ${d.members.length}; i++) if (members[i] == msg.sender) found = true;
        require(found, "only members");
        _;
    }

    // Shares can't change during a vote, so nobody can buy the result.
    function putIn(uint256 dollars) external member {
        require(!voting, "a vote is open");
        require(dollars > 0 && dollars < 1e30, "nothing sent");
        require(totalShares == 0 || pot > 0, "the fund is spent");
        uint256 bought = totalShares == 0 ? dollars : (dollars * totalShares) / pot;
        require(bought > 0, "too small");
        shares[msg.sender] += bought;
        totalShares += bought;
        pot += dollars;
        _take(dollars);
    }

    function suggest(address to_, uint256 amount_) external member {
        require(shares[msg.sender] > 0, "put money in first");
        require(!voting, "a vote is open");
        require(to_ != address(0), "bad address");
        require(amount_ > 0 && amount_ <= pot, "more than the fund has");
        round++;
        voting = true;
        endsAt = block.timestamp + WITHIN;
        payTo = to_;
        payAmount = amount_;
        yesShares = 0;
    }

    function voteYes() external member {
        require(voting, "no vote is open");
        require(block.timestamp < endsAt, "the vote is over");
        require(!voted[round][msg.sender], "already voted");
        require(shares[msg.sender] > 0, "put money in first");
        voted[round][msg.sender] = true;
        yesShares += shares[msg.sender];
        if (yesShares * 10000 > totalShares * NEED) {
            voting = false;
            pot -= payAmount;
            owed[payTo] += payAmount;
        }
    }

    // A vote that ran out of time fails.
    function closeVote() external {
        require(voting, "no vote is open");
        require(block.timestamp >= endsAt, "still voting");
        voting = false;
    }
${
  d.leave
    ? `
    function leave() external {
        require(!voting, "a vote is open");
        uint256 mine = shares[msg.sender];
        require(mine > 0, "nothing due");
        uint256 part = (pot * mine) / totalShares;
        shares[msg.sender] = 0;
        totalShares -= mine;
        pot -= part;
        owed[msg.sender] += part;
    }
`
    : ''
}`,
    }),
  sim: d => {
    const V = 'the venue',
      B = books(d, [...d.members, V]),
      { S, F } = B,
      D6 = 10n ** 6n;
    Object.assign(S, { pot: 0n, total: 0n, sh: {}, vote: null, last: '' });
    const mem = w => d.members.includes(w),
      P = x => (S.total ? Number((x * 1000n) / S.total) / 10 + '%' : '0%');
    F.putIn = (w, x) => {
      if (!mem(w)) return no('only members');
      if (S.vote) return no('a vote is open');
      if (x <= 0n || x >= 10n ** 30n) return no('nothing sent');
      if (S.total && !S.pot) return no('the fund is spent');
      const b = S.total ? (x * S.total) / S.pot : x;
      if (!b) return no('too small');
      S.sh[w] = (S.sh[w] || 0n) + b;
      S.total += b;
      S.pot += x;
      B.take(w, x);
      return yes(
        `${up(w)} put in ${cents2(x)}, so ${w === 'You' ? 'you have' : 'they have'} ${P(S.sh[w])} of the votes.`,
      );
    };
    F.suggest = (w, to, x) => {
      if (!mem(w)) return no('only members');
      if (!S.sh[w]) return no('put money in first');
      if (S.vote) return no('a vote is open');
      if (x <= 0n || x > S.pot) return no('more than the fund has');
      S.vote = { to: to.who, x, ends: S.now + seconds(d.within), yes: 0n, who: {} };
      return yes(`${up(w)} suggested paying ${low(to.who)} ${cents2(x)}. The vote is open.`);
    };
    F.voteYes = w => {
      const v = S.vote;
      if (!mem(w)) return no('only members');
      if (!v) return no('no vote is open');
      if (S.now >= v.ends) return no('the vote is over');
      if (v.who[w]) return no('already voted');
      if (!S.sh[w]) return no('put money in first');
      v.who[w] = true;
      v.yes += S.sh[w];
      const win = v.yes * 10000n > S.total * BigInt(d.need);
      if (win) {
        S.pot -= v.x;
        B.owe(v.to, v.x);
        S.vote = null;
        S.last = `Passed: ${cents2(v.x)} for ${low(v.to)}.`;
      }
      return yes(
        `${up(w)} voted yes. ${P(v.yes)} of the money agrees${win ? `, so ${cents2(v.x)} is ready for ${low(v.to)}.` : '. It isn’t enough yet.'}`,
        { if: { 'yesShares * 10000 > totalShares * NEED': win } },
      );
    };
    F.closeVote = () => {
      if (!S.vote) return no('no vote is open');
      if (S.now < S.vote.ends) return no('still voting');
      S.vote = null;
      S.last = 'The last vote failed.';
      return yes('Time ran out, so the payment didn’t pass.');
    };
    if (d.leave)
      F.leave = w => {
        if (S.vote) return no('a vote is open');
        const m = S.sh[w] || 0n;
        if (!m) return no('nothing due');
        const p = (S.pot * m) / S.total;
        S.sh[w] = 0n;
        S.total -= m;
        S.pot -= p;
        B.owe(w, p);
        return yes(`${up(w)} left with ${cents2(p)}.`);
      };
    const sums = [500n, 300n, 200n, 100n].map(x => x * D6);
    B.moves = () => [
      ...d.members.flatMap((w, i) => [
        { who: w, label: `Put in ${$(sums[i % 4])}`, fn: 'putIn', args: [sums[i % 4]] },
        { who: w, label: `Suggest $400 for ${V}`, fn: 'suggest', args: [{ who: V }, 400n * D6] },
        { who: w, label: 'Vote yes', fn: 'voteYes' },
        ...(d.leave ? [{ who: w, label: 'Leave with my share', fn: 'leave' }] : []),
        ...(S.owed[w] ? [B.out(w)] : []),
      ]),
      B.out(V),
      { who: 'A stranger', label: 'Try to vote', fn: 'voteYes' },
      { who: 'A stranger', label: 'Close a vote that ran out of time', fn: 'closeVote' },
    ];
    B.views = () => [
      ['pot', [], S.pot],
      ['totalShares', [], S.total],
      ['voting', [], !!S.vote],
      ...d.members.map(w => ['shares', [{ who: w }], S.sh[w] || 0n]),
      ...(S.vote ? [['yesShares', [], S.vote.yes]] : []),
    ];
    B.lines = () => [
      `${cents2(S.pot)} in the fund`,
      S.vote
        ? `Voting on ${cents2(S.vote.x)} for ${low(S.vote.to)}: ${P(S.vote.yes)} yes, needs more than ${pct(d.need)}`
        : S.last || 'No vote is open.',
    ];
    B.holds = w => (mem(w) ? P(S.sh[w] || 0n) + ' of the votes' : '');
    B.flow = [
      ['Everyone puts money in', 'their share is their vote', 'putIn'],
      ['Someone suggests a payment', 'one at a time', 'suggest'],
      [`More than ${pct(d.need)} says yes`, `within ${say(d.within)}`, 'voteYes'],
      ['It’s paid', 'no treasurer', r => r.if && Object.values(r.if)[0] && 'voteYes'],
    ];
    B.side = [
      ['Time runs out', 'nothing is paid', 'closeVote'],
      ...(d.leave ? [['Someone leaves', 'with their share', 'leave']] : []),
    ];
    B.jumps = [['1 day', 86400], skip(d.within)];
    return B;
  },
  random: r => ({
    members: ['Ana', 'Ben', 'Cara', 'Dev'].slice(0, r.int(2, 4)),
    need: r.int(1, 9999),
    within: r.days(10),
    ...(r.f() < 0.7 ? { leave: true } : {}),
  }),
};

const wallet = {
  id: 'wallet',
  cat: 'Smart wallets',
  says: {
    who: {
      type: 'pay',
      re: `(?:My|${N}’s) wallet can spend ${M} a day`,
      read: m => ({ owner: m[1] ? who(m[1]) : 'You', daily: usd(m[2]) }),
    },
    big: {
      type: 'approver',
      re: `Bigger payments need (?:(\\d+) of (${LIST})|${N})`,
      read: m => (m[3] ? { need: 1, guards: [who(m[3])] } : { need: Number(m[1]), guards: names(m[2]) }),
      ask: () => [
        'Who has to agree to bigger payments?',
        ['Bigger payments need 2 of Ben, Cara and Dev', 'Bigger payments need 1 of Ben and Cara'],
      ],
    },
    lost: { type: 'time', re: `They can replace (?:${N}|a lost key) after ${D}`, read: m => ({ wait: dur(m[2]) }) },
  },
  check: d =>
    [
      d.guards.length > 9 && 'A wallet can have up to nine helpers.',
      same(...d.guards) && 'The same person is on the list twice.',
      (d.need < 1 || d.need > d.guards.length) &&
        `You need between 1 and ${d.guards.length} people to agree, out of ${d.guards.length}.`,
      d.guards.some(g => same(g, d.owner)) && `${up(d.owner)} can’t be ${own(d.owner)} own helper.`,
      d.wait && seconds(d.wait) < 1 && 'Replacing a key has to take some time, so the owner can stop it.',
    ].filter(Boolean),
  notes: d =>
    [
      !d.wait &&
        'You didn’t set up a way to replace a lost key. If it’s lost, only the money on file stays safe, and nobody can move it.',
    ].filter(Boolean),
  restate: d =>
    `${d.owner === 'You' ? 'My' : up(d.owner) + '’s'} wallet can spend ${$(d.daily)} a day. Bigger payments need ${d.guards.length === 1 ? low(d.guards[0]) : `${d.need} of ${list(d.guards)}`}.${d.wait ? ` They can replace a lost key after ${say(d.wait)}.` : ''}`,
  code: (d, h) => {
    const n = d.guards.length;
    return contract('SmartWallet', d, {
      ...h,
      uses: 'usd',
      consts: [money('DAILY', d.daily), ['NEED', d.need, `out of ${n}`], ...(d.wait ? [sec('WAIT', d.wait)] : [])],
      people: [['owner', d.owner, true]],
      lists: [['guards', d.guards]],
      vars: `
    uint256 public pot;
    uint256 public dayStart;
    uint256 public spentToday;

    uint256 public request; // the number of the latest big payment
    address public payTo;
    uint256 public payAmount; // zero when nothing is waiting
    uint256 public agreed;
    mapping(uint256 => mapping(address => bool)) public said; // request, guard
${
  d.wait
    ? `
    uint256 public round;
    address public nextOwner;
    uint256 public readyAt;
    mapping(uint256 => mapping(address => uint256)) public backing; // round, new owner
    mapping(uint256 => mapping(address => mapping(address => bool))) public backed; // round, new owner, guard
`
    : ''
}`,
      body: `
    modifier guard() {
        bool found;
        for (uint256 i = 0; i < ${n}; i++) if (guards[i] == msg.sender) found = true;
        require(found, "only the helpers");
        _;
    }

    function putIn(uint256 dollars) external {
        require(dollars > 0, "nothing sent");
        pot += dollars;
        _take(dollars);
    }

    // Small payments go straight out, up to the daily limit.
    function spend(address to_, uint256 dollars) external {
        require(msg.sender == owner, "only the owner");
        if (block.timestamp >= dayStart + 1 days) {
            dayStart = block.timestamp;
            spentToday = 0;
        }
        require(dollars <= DAILY && spentToday + dollars <= DAILY, "over the daily limit");
        require(dollars <= pot, "not enough money");
        spentToday += dollars;
        pot -= dollars;
        _send(to_, dollars);
    }

    // Bigger ones wait. Asking again replaces the last request and its votes.
    function ask(address to_, uint256 dollars) external {
        require(msg.sender == owner, "only the owner");
        require(dollars > 0 && dollars <= pot, "not enough money");
        request++;
        payTo = to_;
        payAmount = dollars;
        agreed = 0;
    }

    // A helper names the request, so the owner can't swap it for another at the last second.
    function agree(uint256 id) external guard {
        require(payAmount > 0 && id == request, "not the latest request");
        require(!said[id][msg.sender], "already agreed");
        said[id][msg.sender] = true;
        agreed++;
        if (agreed == NEED) {
            uint256 dollars = payAmount;
            require(dollars <= pot, "not enough money");
            payAmount = 0;
            pot -= dollars;
            _send(payTo, dollars);
        }
    }
${
  d.wait
    ? `
    // For a lost key. Enough helpers name the same new owner, then the old owner has time to say no.
    function replace(address newOwner) external guard {
        require(newOwner != address(0) && newOwner != owner, "bad address");
        require(readyAt == 0, "already waiting");
        require(!backed[round][newOwner][msg.sender], "already agreed");
        backed[round][newOwner][msg.sender] = true;
        backing[round][newOwner]++;
        if (backing[round][newOwner] == NEED) {
            nextOwner = newOwner;
            readyAt = block.timestamp + WAIT;
        }
    }

    function stopReplace() external {
        require(msg.sender == owner, "only the owner");
        round++;
        readyAt = 0;
    }

    function finishReplace() external {
        require(readyAt != 0, "nothing waiting");
        require(block.timestamp >= readyAt, "too early");
        owner = nextOwner;
        round++;
        readyAt = 0;
        payAmount = 0; // the old owner's request goes with them
    }
`
    : ''
}`,
    });
  },
  sim: d => {
    const NEW = d.owner === 'You' ? 'Your new phone' : 'The new phone',
      SHOP = 'the shop',
      B = books(d, [d.owner, ...d.guards, SHOP]),
      { S, F } = B,
      L = BigInt(d.daily),
      T = L * 20n;
    Object.assign(S, {
      pot: 0n,
      owner: d.owner,
      day: null,
      spent: 0n,
      req: 0,
      ask: null,
      round: 0,
      back: {},
      next: null,
      ready: null,
    });
    const g = w => d.guards.includes(w);
    F.putIn = (w, x) =>
      x <= 0n ? no('nothing sent') : ((S.pot += x), B.take(w, x), yes(`${up(w)} put in ${cents2(x)}.`));
    F.spend = (w, to, x) => {
      if (w !== S.owner) return no('only the owner');
      const fresh = S.day === null || S.now >= S.day + 86400,
        used = fresh ? 0n : S.spent;
      if (used + x > L) return no('over the daily limit');
      if (x > S.pot) return no('not enough money');
      if (fresh) S.day = S.now;
      S.spent = used + x;
      S.pot -= x;
      B.pay(to.who, x);
      return yes(`${cents2(x)} went to ${low(to.who)}. ${cents2(L - S.spent)} is left for today.`, {
        if: { 'block.timestamp >= dayStart + 1 days': fresh },
      });
    };
    F.ask = (w, to, x) => {
      if (w !== S.owner) return no('only the owner');
      if (x <= 0n || x > S.pot) return no('not enough money');
      S.req++;
      S.ask = { to: to.who, x, n: 0, who: {} };
      return yes(`${up(w)} asked to send ${cents2(x)} to ${low(to.who)}.`);
    };
    F.agree = (w, id) => {
      const a = S.ask;
      if (!g(w)) return no('only the helpers');
      if (!a || Number(id) !== S.req) return no('not the latest request');
      if (a.who[w]) return no('already agreed');
      const go = a.n + 1 === d.need;
      if (go && a.x > S.pot) return no('not enough money');
      a.who[w] = true;
      a.n++;
      if (go) {
        S.pot -= a.x;
        B.pay(a.to, a.x);
        S.ask = null;
      }
      return yes(
        go
          ? `${up(w)} agreed. That’s enough, so ${cents2(a.x)} went to ${low(a.to)}.`
          : `${up(w)} agreed. That’s ${a.n} of ${d.need}.`,
        { if: { 'agreed == NEED': go } },
      );
    };
    if (d.wait) {
      F.replace = (w, to) => {
        if (!g(w)) return no('only the helpers');
        const n = to.who,
          k = n + '|';
        if (n === S.owner) return no('bad address');
        if (S.ready !== null) return no('already waiting');
        if (S.back[k + w]) return no('already agreed');
        S.back[k + w] = 1;
        const c = (S.back[k] = (S.back[k] || 0) + 1),
          go = c === d.need;
        if (go) {
          S.next = n;
          S.ready = S.now + seconds(d.wait);
        }
        return yes(
          go
            ? `${up(w)} agreed. ${up(n)} takes over in ${say(d.wait)}, unless ${low(S.owner)} ${s_(S.owner, 'say')} no.`
            : `${up(w)} backed ${low(n)}. That’s ${c} of ${d.need}.`,
          { if: { 'backing[round][newOwner] == NEED': go } },
        );
      };
      F.stopReplace = w =>
        w !== S.owner
          ? no('only the owner')
          : (S.round++, (S.back = {}), (S.ready = null), yes(`${up(w)} said no. Nothing changes.`));
      F.finishReplace = () =>
        S.ready === null
          ? no('nothing waiting')
          : S.now < S.ready
            ? no('too early')
            : ((S.owner = S.next),
              S.round++,
              (S.back = {}),
              (S.ready = null),
              (S.ask = null),
              yes(`${up(S.owner)} controls the wallet now. The old key is useless.`));
    }
    delete F.withdraw;
    B.moves = () => {
      const o = S.owner;
      return [
        { who: d.owner, label: `Put in ${cents2(T)}`, fn: 'putIn', args: [T] },
        ...[...new Set([o, d.owner])].flatMap(w => [
          { who: w, label: `Spend ${cents2(L / 2n)} at the shop`, fn: 'spend', args: [{ who: SHOP }, L / 2n] },
          { who: w, label: `Spend ${cents2(L * 4n)} at the shop`, fn: 'spend', args: [{ who: SHOP }, L * 4n] },
          { who: w, label: `Ask to send ${cents2(L * 4n)}`, fn: 'ask', args: [{ who: SHOP }, L * 4n] },
        ]),
        ...d.guards.flatMap(w => [
          { who: w, label: 'Agree to the big payment', fn: 'agree', args: [S.req] },
          ...(d.wait
            ? [{ who: w, label: `Hand the wallet to ${low(NEW.toLowerCase())}`, fn: 'replace', args: [{ who: NEW }] }]
            : []),
        ]),
        ...(d.wait
          ? [
              { who: d.owner, label: 'Stop the handover', fn: 'stopReplace' },
              { who: NEW, label: 'Take over', fn: 'finishReplace' },
            ]
          : []),
        { who: 'A stranger', label: 'Steal it all', fn: 'spend', args: [{ who: 'A stranger' }, S.pot] },
      ];
    };
    B.views = () => [
      ['pot', [], S.pot],
      ['owner', [], { who: S.owner }],
      ['payAmount', [], S.ask?.x || 0n],
    ];
    B.lines = () => [
      `${cents2(S.pot)} inside`,
      `Controlled by ${low(S.owner)}`,
      ...(S.ask ? [`Waiting: ${cents2(S.ask.x)} for ${low(S.ask.to)}, ${S.ask.n} of ${d.need}`] : []),
      ...(S.ready !== null ? [`${up(S.next)} takes over on day ${Math.ceil(S.ready / 86400)}`] : []),
    ];
    B.flow = [
      ['Money goes in', '', 'putIn'],
      ['Small payment', `up to ${$(L)} a day`, 'spend'],
      ['Big payment', `${d.need} of ${d.guards.length} agree`, ['ask', 'agree']],
    ];
    B.side = d.wait
      ? [
          ['The key is lost', 'the helpers name a new one', ['replace', 'finishReplace']],
          ['It was a trick', `${low(d.owner)} ${s_(d.owner, 'say')} no in time`, 'stopReplace'],
        ]
      : [];
    B.jumps = [['1 hour', 3600], ['1 day', 86400], ...(d.wait ? [skip(d.wait)] : [])];
    return B;
  },
  random: r => {
    const guards = ['Ben', 'Cara', 'Dev', 'Elena'].slice(0, r.int(1, 4));
    return {
      owner: r.pick(['Ana', 'You']),
      daily: r.cash(),
      need: r.int(1, guards.length),
      guards,
      ...(r.f() < 0.7 ? { wait: r.days(5) } : {}),
    };
  },
};

export const KINDS = Object.fromEntries(
  [cover, delivery, priced, loan, pool, tickets, coin, club, wallet].map(k => [k.id, k]),
);
export const kindOf = text =>
  Object.values(KINDS).find(k =>
    text.split(/[.;\n](?=\s|$)/).some(s => new RegExp(`^${k.says.who.re}$`).test(s.trim())),
  );
