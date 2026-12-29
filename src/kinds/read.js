// Reads a deal of one kind. Each sentence has to match one clause from start to finish. Nothing is skipped or guessed.
export function read(kind, text) {
  const deal = { kind: kind.id };
  const clauses = Object.entries(kind.says);
  const found = new Set();
  const spans = [];
  const issues = [];
  const report = (level, text) => issues.push({ level, text });

  // A sentence ends at a semicolon, a new line, or a period that isn't inside a number.
  for (const match of text.matchAll(/(?:[^.;\n]|\.(?=\S))+/g)) {
    const sentence = match[0].trim();
    if (!sentence) continue;
    const start = match.index + match[0].length - match[0].trimStart().length;
    const span = { start, end: start + sentence.length, type: 'unknown' };
    spans.push(span);

    const [id, clause] = clauses.find(([, { re }]) => new RegExp(`^${re}$`).test(sentence)) || [];
    if (!clause) {
      report('error', `I don’t know what to do with “${sentence}”. Reword it or take it out.`);
      continue;
    }
    span.type = clause.type || 'step';
    if (found.has(id)) report('error', 'The deal covers the same thing twice.');
    try {
      Object.assign(deal, clause.read(new RegExp(`^${clause.re}$`).exec(sentence)));
      found.add(id);
    } catch (error) {
      report('error', error.message);
    }
  }

  if (!issues.length)
    for (const [id, clause] of clauses) {
      if (!clause.ask || found.has(id)) continue;
      const [question, answers] = clause.ask(deal);
      const fixes = answers.map(answer => ({ label: answer, append: '. ' + answer }));
      issues.push({ level: 'question', text: question, fixes });
    }
  if (!issues.length) for (const problem of kind.check?.(deal) || []) report('error', problem);
  if (!issues.length) for (const note of kind.notes?.(deal) || []) report('assumed', note);
  return { deal, spans, issues, ok: issues.every(issue => issue.level === 'assumed') };
}
