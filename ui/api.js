import { callWithSync } from '../src/wait.js';
import { trustedPage } from '../src/repository.js';
export const local = import.meta.env.DEV && window.parent === window;
const bridge = local ? null : import('@forge/bridge');
if (bridge) bridge.then(({ view }) => view.theme.enable()).catch(() => {});

export const call = (op,input) => callWithSync(invoke,op,input);

async function invoke(op,input) {
  if (local) return fetch('/__preview', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ op, input }),
  }).then(r => r.json());
  // A navigation can detach the Forge bridge without resolving the in-flight call.
  // Never retry writes automatically. A fresh report can read the durable checkpoint.
  let timer;
  try {
    return await Promise.race([
      (await bridge).invoke(op,input),
      new Promise((_,reject) => { timer = setTimeout(() =>
        reject(Error('Jira did not respond. Refresh to check the last saved step.')), 35000); }),
    ]);
  } finally { clearTimeout(timer); }
}

export function openJira(key) {
  if (local) return;
  return bridge.then(({ router }) => router.open('/browse/' + encodeURIComponent(key)));
}

// Only repository pages built from validated names leave the app.
export function openExternal(url) {
  if (!trustedPage(url)) return;
  if (!local) return bridge.then(({ router }) => router.open(url));
}
