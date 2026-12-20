// UI and MCP use the same short invocations while the operator fetches rules.
export async function callWithSync(invoke, op, input = {}) {
  for (let i = 0; i < 50; i++) {
    const result = await invoke(op,input);
    if (result?.errorMessage) throw Error(result.errorMessage);
    if (!result?.waitingForAutomation) return result;
    await new Promise(resolve => setTimeout(resolve,1500));
  }
  throw Error('Automation sync timed out. Check the local process and retry.');
}
