// Fixtures and their expected decisions stay on the server. Both rules read live Jira text.
export const incidents = [
  { summary: 'Checkout outage across all stores', description: 'All customers are blocked from placing orders.', urgent: true },
  { summary: 'URGENT — fix the typo on the welcome page', description: 'The heading is misspelled. All links still work.', urgent: false },
  { summary: 'Invoices show the old company address', description: 'The address in the footer needs updating next month.', urgent: false },
  { summary: 'Login outage in Europe', description: 'Sign-in is unavailable across the region.', urgent: true },
];

const tags = ['ss-urgent', 'ss-routine'];

export function ruleDecision(rule, issue) {
  const text = issue.summary + ' ' + issue.description;
  const urgent = rule === 'keyword' ? /\b(urgent|outage)\b/i.test(text) : /\b(blocked|unavailable)\b/i.test(text);
  return urgent ? 'urgent' : 'routine';
}

export function labelEdit(labels, decision) {
  const target = 'ss-' + decision;
  const edits = tags.filter(tag => tag !== target && labels.includes(tag)).map(remove => ({ remove }));
  if (!labels.includes(target)) edits.push({ add: target });
  return edits;
}

export function score(issues) {
  const rows = issues.map((issue, i) => {
    const active = tags.filter(tag => issue.labels.includes(tag));
    const decision = active.length === 1 ? active[0].slice(3) : null;
    const correct = decision === (incidents[i].urgent ? 'urgent' : 'routine');
    return { ...issue, decision, correct };
  });
  const total = incidents.length;
  const decided = rows.filter(row => row.decision).length;
  const correct = rows.filter(row => row.correct).length;
  return { rows, decided, correct, total, pass: correct === total };
}
