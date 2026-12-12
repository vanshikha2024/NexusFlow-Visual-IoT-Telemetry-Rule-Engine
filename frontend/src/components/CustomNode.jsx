import { Handle, Position } from '@xyflow/react';
import { getNodeSummary } from '../nodeTypes';

export default function CustomNode({ data, selected }) {
  const isSource = data.category === 'Data Source';
  const isAction = data.category === 'Action Trigger';
  const issues = data.issues ?? [];
  const live = data.live;
  const eng = data.engine;
  const size = Math.max(1, Number(data.config?.windowSize) || 1);
  return (
        <div className={`nf-node ${selected ? 'selected' : ''} ${data.flash ? 'flash' : ''}`} style={{ borderColor: issues.length ? '#f59e0b' : data.color }}>
      {!isSource && <Handle type="target" position={Position.Left} id="input" />}
      <div className="nf-node-cat" style={{ color: data.color }}>{data.category}</div>
      <div className="nf-node-label">{data.label}</div>
      {issues.length > 0 && (
        <div className="nf-node-warn" title={issues.join('\n')}>⚠ {issues.length} issue{issues.length > 1 ? 's' : ''}</div>
      )}
      <div className="nf-node-sub">{getNodeSummary(data.type, data.config)}</div>
      {live && (
        <div className="nf-node-live">
          <span className="live-dot" /> {live.value} {data.config?.unit ?? ''}
        </div>
      )}
      {eng && data.type === 'movingAverage' && (
        <div className="nf-node-live">
          {eng.out != null ? `avg ${eng.out}` : `collecting ${eng.window.length}/${size}`}
        </div>
      )}
      {eng && data.type === 'threshold' && eng.passing !== null && (
        <div className={`nf-node-state ${eng.passing ? 'hit' : 'ok'}`}>
          {eng.input} {eng.passing ? 'passes' : 'below limit'}
        </div>
      )}
      {eng && isAction && eng.triggered > 0 && (
        <div className="nf-node-state hit">Fired {eng.triggered}×</div>
      )}
      {!isAction && <Handle type="source" position={Position.Right} id="output" />}
    </div>
  );
}