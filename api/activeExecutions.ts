export type ActiveExecutionTarget = {
  requestId: number;
  instanceId: number | null;
};

type ActiveExecutionEntry = ActiveExecutionTarget & { count: number };

const activeExecutions = new Map<string, ActiveExecutionEntry>();

function targetKey(requestId: number, instanceId?: number | null) {
  return instanceId == null ? `request:${requestId}` : `instance:${instanceId}`;
}

/**
 * Register an editor Send operation until its response has been fully persisted.
 * A counter keeps the state correct if the same target is executed by two tabs.
 */
export function beginActiveExecution(
  requestId?: number,
  instanceId?: number | null,
) {
  if (requestId == null) return () => undefined;

  const key = targetKey(requestId, instanceId);
  const current = activeExecutions.get(key);
  activeExecutions.set(key, {
    requestId,
    instanceId: instanceId ?? null,
    count: (current?.count ?? 0) + 1,
  });

  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    const entry = activeExecutions.get(key);
    if (!entry || entry.count <= 1) {
      activeExecutions.delete(key);
      return;
    }
    activeExecutions.set(key, { ...entry, count: entry.count - 1 });
  };
}

export function listActiveExecutions(): ActiveExecutionTarget[] {
  return [...activeExecutions.values()].map(({ requestId, instanceId }) => ({
    requestId,
    instanceId,
  }));
}
