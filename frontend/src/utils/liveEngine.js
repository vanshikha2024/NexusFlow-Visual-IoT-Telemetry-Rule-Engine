// Client-side live preview of the workflow: mirrors the backend's rules
// (sliding-window moving average, threshold filter, action sinks) so the canvas
// can show what each node is doing as readings arrive.
//
// state[nodeId] = { out, input, emittedAt, window, passing, triggered }

const MAX_DEPTH = 50; // safety net in case a loaded workflow contains a loop

export function buildGraph(nodes, edges) {
  const byId = {};
  nodes.forEach((n) => { byId[n.id] = { id: n.id, type: n.type, label: n.data.label, category: n.data.category, config: n.data.config ?? {} }; });
  const outgoing = {};
  edges.forEach((e) => {
    if (byId[e.source] && byId[e.target]) (outgoing[e.source] ||= []).push(e.target);
  });
  const edgeIds = edges.filter((e) => byId[e.source] && byId[e.target]);
  return { byId, outgoing, edgeIds };
}

export function compare(value, operator, limit) {
  switch (operator) {
    case '>': return value > limit;
    case '>=': return value >= limit;
    case '<': return value < limit;
    case '<=': return value <= limit;
    case '==': return value === limit;
    case '!=': return value !== limit;
    default: return false;
  }
}

// Feeds one telemetry event through the graph. Mutates `state`.
export function ingest(graph, state, event, now = Date.now()) {
  const get = (id) => (state[id] ||= { out: null, input: null, emittedAt: 0, window: [], passing: null, triggered: 0 });

  const emit = (node, value, depth) => {
    const st = get(node.id);
    st.out = value;
    st.emittedAt = now;
    (graph.outgoing[node.id] ?? []).forEach((targetId) => {
      const target = graph.byId[targetId];
      if (target) receive(target, value, depth + 1);
    });
  };

  const receive = (node, value, depth) => {
    if (depth > MAX_DEPTH) return;
    const st = get(node.id);
    st.input = value;

    if (node.type === 'movingAverage') {
      const size = Math.max(1, Number(node.config.windowSize) || 1);
      st.window.push(value);
      if (st.window.length > size) st.window.splice(0, st.window.length - size);
      if (st.window.length >= size) {
        const avg = st.window.reduce((a, b) => a + b, 0) / st.window.length;
        emit(node, Number(avg.toFixed(2)), depth);
      }
    } else if (node.type === 'threshold') {
      st.passing = compare(value, node.config.operator, Number(node.config.threshold));
      if (st.passing) emit(node, value, depth);
    } else if (node.category === 'Action Trigger') {
      st.triggered += 1;
      st.out = value;
      st.emittedAt = now;
    }
  };

  Object.values(graph.byId).forEach((node) => {
    if (node.category === 'Data Source' && node.config.sensorId === event.sensorId) {
      emit(node, event.value, 0);
    }
  });
}