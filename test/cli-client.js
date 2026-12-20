import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import YAML from 'yaml';
import { toolClient } from '../cli/tools.mjs';
import { command } from '../cli/scratchspace.mjs';
import { actions } from '../src/actions.js';

// Substitute only the MCP transport. No HTTP listener or second CLI registry.
// Exercise the manifest's actual tool names, input contracts and Forge handlers.
export function cliClient(run) {
  const { modules } = YAML.parse(readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8'));
  const handlers = actions(async (op,input) => {
    try { return await run(op,input); }
    catch (error) { return {errorMessage:error.message}; }
  });
  const tools = modules['rovo:mcp'][0].tools.map(name => {
    const action = modules.action.find(a => a.key === name);
    const properties = action.inputs;
    const required = Object.keys(properties).filter(key => properties[key].required);
    return {name:name + '_development',inputSchema:{properties,required},handler:handlers[action.function]};
  });
  async function rpc(method,params) {
    if (method === 'tools/list') return {tools};
    assert.equal(method,'tools/call');
    const tool = tools.find(t => t.name === params.name);
    for (const [key,value] of Object.entries(params.arguments))
      assert.equal(typeof value,tool.inputSchema.properties[key].type,key);
    const result = await tool.handler(params.arguments);
    const value = Array.isArray(result) ? {content:result} : result;
    return {content:[{type:'text',text:JSON.stringify(value)}]};
  }
  return (...argv) => command(argv,() => toolClient(rpc,'development'));
}
