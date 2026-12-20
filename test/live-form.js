import { randomUUID } from 'node:crypto';

// Real Jira form design, with each question wired into the document layout.
export function intake(name, types = ['ts','tl','no','da','dt','ti','te','tu','cd','cl','cm','cs','us','um','rt','at']) {
  const questions = {};
  const content = types.map((type,i) => {
    const id = i+1;
    questions[id] = { label:'Field ' + type, type, validation:{rq:i === 0},
      ...(type.startsWith('c') && {choices:[{id:'1',label:'Alpha'},{id:'2',label:'Beta'}]}) };
    return {type:'extension',attrs:{extensionKey:'question',extensionType:'com.thinktilt.proforma',
      parameters:{id},layout:'default',localId:randomUUID()}};
  });
  return {design:{settings:{name,primaryLocale:'en-US',language:'en',submit:{lock:true,pdf:false}},
    layout:[{type:'doc',version:1,content}],questions,sections:{},conditions:{}}};
}
