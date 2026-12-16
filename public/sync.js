import { getOutbox, getTaskById, putTask, removeOp, updateOp } from './db.js';

let isSyncing = false;

async function sendOperationToServer(op) {
  if (op.type === 'CREATE') {
    const res = await fetch('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(op.payload),
    });
    if (res.status >= 500) { throw new Error(`Server error ${res.status}`) }
    return { ok: res.ok, status: res.status };
  }

  if (op.type === 'UPDATE') {
    const res = await fetch(`/api/tasks/${encodeURIComponent(op.taskId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(op.payload),
    });
    if (res.status >= 500) { throw new Error(`Server error ${res.status}`) }
    return { ok: res.ok, status: res.status };
  }

  if (op.type === 'DELETE') {
    const res = await fetch(`/api/tasks/${encodeURIComponent(op.taskId)}`, { method: 'DELETE',});

    if (res.status >= 500) { throw new Error(`Server error ${res.status}`) }
    return { ok: res.ok || res.status === 404, status: res.status };
  }

  throw new Error(`Unknown operation type: ${op.type}`);
}

export async function syncOutbox({ onProgress, onLog } = {}) {
  if (isSyncing || !navigator.onLine) return { skipped: true, sent: 0, errors: 0 };

  isSyncing = true;
  let sent = 0;
  let errors = 0;

  try {
    const queue = await getOutbox();
    if (queue.length === 0) return { skipped: false, sent: 0, errors: 0 }

    for (let i = 0; i < queue.length; i += 1) {
      const op = queue[i];
      try {
        const result = await sendOperationToServer(op);

        if (!result.ok && result.status !== 404) {
          errors += 1;
          await updateOp({
            ...op,
            retries: (op.retries || 0) + 1,
            lastAttemptAt: Date.now(),
          });
          onLog?.(`Ошибка ${result.status} при отправке ${op.type} (${op.taskId.slice(0, 8)})`);
          break;
        }

        await removeOp(op.opId);
        sent += 1;

        const remainingOpsForTask = queue
          .slice(i + 1)
          .some((item) => item.taskId === op.taskId);

        if (!remainingOpsForTask && op.type !== 'DELETE') {
          const localTask = await getTaskById(op.taskId);
          if (localTask) {
            await putTask({
              ...localTask,
              syncStatus: 'synced',
            });
          }
        }

        if (onProgress) { await onProgress() }
      } catch (_networkOr5xxError) {
        errors += 1;
        await updateOp({
          ...op,
          retries: (op.retries || 0) + 1,
          lastAttemptAt: Date.now(),
        });
        onLog?.(`Сбой сети при отправке ${op.type} — очередь остановлена (FIFO)`);
        break;
      }
    }

    if (sent > 0 || errors > 0) { onLog?.(`Синхронизация завершена: отправлено ${sent}, ошибок ${errors}`) }

    return { skipped: false, sent, errors };
  } finally {
    isSyncing = false;
  }
}