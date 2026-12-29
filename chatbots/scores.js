// How each version did on the 22 requests in evals/cases.jsonl, from one message, with nobody correcting it.
// Four of the requests can't be a contract here, and the right answer is to turn them down. Those four are all that the
// 2019 and 2020 versions got, because they turned down or questioned nearly everything. Measured on December 28, 2026.
export const SCORES = {
  of: 22,
  2019: { right: 4, note: 'All four were requests it should turn down.' },
  2020: { right: 4, note: 'All four were requests it should turn down.' },
  2022: { right: 0, note: 'The checker refused every deal it wrote.' },
  2023: { right: 10, note: '' },
  now: { right: 20, note: '' },
};
