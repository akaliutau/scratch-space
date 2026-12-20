// The step names the work the next resume call will perform. Large projects
// can spend several calls in one step, with more detail in progress.
const labels = {
  snapshot: 'Reading project settings',
  configure: 'Copying project settings',
  project: 'Creating the isolated project',
  verify: 'Verifying isolation',
  resources: 'Copying project resources',
  seed: 'Copying work items',
};

export function stepLabel(row) {
  if (typeof row.progress === 'string' && row.progress) return row.progress;
  if (row.step === 'seed' && row.expected === 0) return 'Finishing setup';
  return labels[row.step] || 'Finishing setup';
}
