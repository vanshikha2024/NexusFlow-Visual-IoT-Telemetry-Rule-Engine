import { useEffect, useState } from "react";

const WS_URL =
  import.meta.env.VITE_WS_URL ||
  "ws://localhost:5000/ws";

export default function useWorkflowActivity(
  workflowId,
  workflowStatus
) {
  const [activity, setActivity] = useState(null);

  useEffect(() => {
    if (!workflowId || workflowStatus !== "active") {
      return;
    }

    let socket;
    let disposed = false;
    let reconnectTimer;

    const glowTimers = new Map();

    const connect = () => {
      if (disposed) return;

      socket = new WebSocket(WS_URL);

      socket.onmessage = (message) => {
        try {
          const frame = JSON.parse(message.data);

          if (frame.type !== "workflow_activity") {
            return;
          }

          const event = frame.payload;

          if (
            String(event?.workflowId) !== String(workflowId) ||
            !event?.nodeId
          ) {
            return;
          }

          const nodeId = event.nodeId;

          setActivity((previous) => ({
            workflowId,
            nodes: {
              ...(previous?.workflowId === workflowId
                ? previous.nodes
                : {}),
              [nodeId]: true,
            },
          }));

          clearTimeout(glowTimers.get(nodeId));

          glowTimers.set(
            nodeId,
            setTimeout(() => {
              setActivity((previous) => {
                if (previous?.workflowId !== workflowId) {
                  return previous;
                }

                const nodes = { ...previous.nodes };
                delete nodes[nodeId];

                return { workflowId, nodes };
              });

              glowTimers.delete(nodeId);
            }, 1500)
          );
        } catch (error) {
          console.error("Invalid workflow activity:", error);
        }
      };

      socket.onclose = () => {
        if (!disposed) {
          reconnectTimer = setTimeout(connect, 2000);
        }
      };
    };

    connect();

    return () => {
      disposed = true;

      clearTimeout(reconnectTimer);

      glowTimers.forEach((timer) => clearTimeout(timer));
      glowTimers.clear();

      if (socket) {
        socket.onmessage = null;
        socket.onclose = null;
        socket.close();
      }
    };
  }, [workflowId, workflowStatus]);

  if (
    workflowStatus !== "active" ||
    activity?.workflowId !== workflowId
  ) {
    return {};
  }

  return activity.nodes;
}