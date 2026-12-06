import { useEffect, useRef, useState } from 'react';

// Native WebSocket to the backend gateway (backend/src/websocket/telemetry.gateway.js).
const WS_URL = import.meta.env.VITE_WS_URL || 'ws://localhost:5000/ws/telemetry';

// status: 'closed' | 'connecting' | 'open'
export default function useServerFeed({ enabled, workflowId, onEvent }) {
  const [status, setStatus] = useState('closed');
  const socketRef = useRef(null);
  const onEventRef = useRef(onEvent);
  const workflowRef = useRef(workflowId);
  onEventRef.current = onEvent;
  workflowRef.current = workflowId;

  useEffect(() => {
    if (!enabled) {
      setStatus('closed');
      return undefined;
    }
    let stopped = false;
    let retries = 0;
    let timer;

    const connect = () => {
      setStatus('connecting');
      const ws = new WebSocket(WS_URL);
      socketRef.current = ws;

      ws.onopen = () => {
        retries = 0;
        setStatus('open');
        if (workflowRef.current) {
          ws.send(JSON.stringify({ type: 'subscribe_workflow', workflowId: workflowRef.current }));
        }
      };
      ws.onmessage = (e) => {
        try { onEventRef.current?.(JSON.parse(e.data)); } catch { /* ignore bad frames */ }
      };
      ws.onclose = () => {
        setStatus('closed');
        if (!stopped) {
          retries += 1;
          timer = setTimeout(connect, Math.min(1000 * 2 ** retries, 15000));
        }
      };
      ws.onerror = () => ws.close();
    };

    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      socketRef.current?.close();
    };
  }, [enabled]);

  // Re-subscribe when a different saved workflow is opened.
  useEffect(() => {
    const ws = socketRef.current;
    if (ws && ws.readyState === 1 && workflowId) {
      ws.send(JSON.stringify({ type: 'subscribe_workflow', workflowId }));
    }
  }, [workflowId]);

  return status;
}