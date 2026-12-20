import React, { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { MergeView, unifiedMergeView } from '@codemirror/merge';

export default function Difference({detail,source,copy}) {
  const ref = useRef(null);
  useEffect(() => {
    const parent = ref.current;
    const narrow = window.matchMedia('(max-width: 720px)');
    let view;
    function draw() {
      view?.destroy();
      const extensions = [EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.lineWrapping];
      const collapseUnchanged = {margin:3,minSize:8};
      view = narrow.matches ?
        new EditorView({parent,doc:detail.right,extensions:[...extensions,
          unifiedMergeView({original:detail.left,mergeControls:false,collapseUnchanged})]}) :
        new MergeView({parent,a:{doc:detail.left,extensions},b:{doc:detail.right,extensions},collapseUnchanged});
    }
    draw();
    narrow.addEventListener('change',draw);
    return () => { view.destroy(); narrow.removeEventListener('change',draw); };
  },[detail]);
  return <div className="difference">
    <div className="difference-head"><strong>Source · {source}</strong><strong>Scratch · {copy}</strong></div>
    {detail.redacted && <small className="rule-line">The underlying settings differ. This view omits private values and some Jira metadata.</small>}
    <div ref={ref} className="difference-body"/>
  </div>;
}
