// The deals on the shelf. Each one is a complete deal the checker accepts, and a test makes sure it stays that way.
export const SCENARIOS = [
  {
    name: 'Build a house',
    cat: 'Construction',
    link: true,
    text: 'Ben pays Ana $120,000 when the foundation passes inspection, then $180,000 when the roof is on. Refund Ben after 300 days. 2 of Ben, the architect and the bank approve. Each payment loses 1% for every week after 150 days, up to 10%. Each bad weather day from Chainlink adds a day to the deadlines, up to 30 days. If steel goes up more than 10%, pay the extra, up to 5%. Hold back 10% of each payment for 60 days. The engineer settles arguments.',
    why: 'People judge the work. Chainlink reports the weather and the steel price.',
  },
  {
    name: 'A flight that’s late',
    cat: 'Insurance',
    link: true,
    text: 'The insurer covers me for $500. I pay $25 for it. Pay out if the flight delay is above 120 minutes. Cover ends after 7 days.',
    why: 'No claim form. The delay itself pays you.',
  },
  {
    name: 'A dry season',
    cat: 'Insurance',
    link: true,
    text: 'The insurer covers the farm for $50,000. The farm pays $2,000 for it. Pay out if the rain in Fresno is below 100 millimeters. Cover ends after 120 days.',
    why: 'The payout depends on the rain, so nobody has to inspect the field.',
  },
  {
    name: 'A truck of strawberries',
    cat: 'Shipping and sensors',
    link: true,
    text: 'The shop pays the grower $10,000 when Chainlink reports the delivery. Each hour above 8 degrees takes off 5%, up to 50%. Refund the shop after 30 days.',
    why: 'A thermometer in the truck sets the price.',
  },
  {
    name: 'Paid in ETH, priced in dollars',
    cat: 'Payments',
    link: true,
    text: 'Ben pays Ana $2,000 in ETH when the site is live. Ben approves. Ben leaves 2 ETH. Refund Ben after 60 days.',
    why: 'Ana gets $2,000 worth, whatever ETH does.',
  },
  {
    name: 'Borrow against ETH',
    cat: 'Lending',
    link: true,
    text: 'Ben borrows $1,000 from Ana and leaves 1 ETH. Ben pays back $1,100 within 30 days. Ana can take the ETH if it’s worth less than $1,300.',
    why: 'No credit check, because the contract holds something worth more.',
  },
  {
    name: 'A swap pool',
    cat: 'Trading',
    text: 'Ana opens a pool with 10 ETH and $15,000. Each trade pays 0.3%.',
    why: 'People trade with the pool, and a formula sets the price.',
  },
  {
    name: 'Concert tickets',
    cat: 'Tickets and collectibles',
    text: 'The venue sells 500 tickets called Cow Night for $40 each. The band gets 10% of every resale. Nobody can resell for more than $60.',
    why: 'The band earns on every resale, and scalpers hit a wall.',
  },
  {
    name: 'A coin and an airdrop',
    cat: 'Coins',
    text: 'Make 1,000,000 coins called Cow Coin with the symbol COW. Ben, Cara and Dev can each claim 5,000 within 30 days. Ana gets the rest.',
    why: 'A fixed number of coins, and a list of people who can claim some.',
  },
  {
    name: 'A group fund',
    cat: 'Voting together',
    text: 'Ana, Ben and Cara pool their money. A payment passes when more than 50% of the money says yes within 7 days. Anyone can leave with their share.',
    why: 'A shared account with no treasurer.',
  },
  {
    name: 'A wallet with a limit',
    cat: 'Smart wallets',
    text: 'My wallet can spend $500 a day. Bigger payments need 2 of Ben, Cara and Dev. They can replace a lost key after 3 days.',
    why: 'A thief gets one day’s limit at most, and a lost key isn’t the end.',
  },
  {
    name: 'Buy a company',
    cat: 'Mergers',
    text: 'The buyer pays the founder $800,000 when the company changes hands, then $200,000 when sales reach the target. Refund the buyer after 540 days. 2 of the buyer, the accountant and the lawyer approve. Hold back 15% of each payment for 365 days. The arbitrator settles arguments.',
    why: 'An earnout, a vote, a holdback and an arbitrator.',
  },
];
export const SIMPLE = [
  [
    'A freelance job',
    'Pay Ana $500 when the wireframes are approved, then $1,500 when the site is live. Refund whatever is left after 90 days.',
  ],
  [
    'Selling a car',
    'The buyer pays the seller 2 ETH when the title is transferred. The agent approves. Refund the buyer after 45 days.',
  ],
  ['Splitting sales', 'Split every sale 60% to Ana, 30% to Ben and 10% to Cy.'],
  ['Startup shares', 'Vest 10,000 USDC to Ana over 4 years with a 1 year cliff. I can cancel anytime.'],
  ['A monthly retainer', 'Pay Ana $2,000 every month for 6 months. I can cancel anytime.'],
  ['Something missing', 'Pay Ana $500 when the design is approved.'],
];
