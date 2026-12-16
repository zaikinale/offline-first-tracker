import {
  deleteTaskLocal,
  enqueueOp,
  getAllTasks,
  getOutbox,
  putTask,
  replaceAllSyncedTasks,
} from './db.js';
import { syncOutbox } from './sync.js';

const networkBadge = document.getElementById('network-badge');
const queueCounter = document.getElementById('queue-counter');
const syncBtn = document.getElementById('sync-btn');
const taskForm = document.getElementById('task-form');
const taskTitleInput = document.getElementById('task-title');
const taskPrioritySelect = document.getElementById('task-priority');
const taskListEl = document.getElementById('task-list');
const syncLogEl = document.getElementById('sync-log');

const MAX_LOG_ITEMS = 12;

function formatTime() {
  return new Date().toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function appendLog(message) {
  const li = document.createElement('li');
  li.textContent = `${formatTime()} — ${message}`;
  syncLogEl.prepend(li);
  while (syncLogEl.children.length > MAX_LOG_ITEMS) {
    syncLogEl.removeChild(syncLogEl.lastChild);
  }
}

function renderNetworkStatus() {
  const online = navigator.onLine;
  networkBadge.textContent = online ? 'Онлайн' : 'Офлайн';
  networkBadge.className = `badge ${online ? 'badge--online' : 'badge--offline'}`;
}

async function renderQueueCounter() {
  const queue = await getOutbox();
  queueCounter.textContent = `В очереди на отправку: ${queue.length}`;
}

function renderTasks(tasks) {
  taskListEl.innerHTML = '';

  if (tasks.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'task-item__meta';
    empty.textContent = 'Задач пока нет';
    taskListEl.appendChild(empty);
    return;
  }

  for (const task of tasks) {
    const li = document.createElement('li');
    li.className = 'task-item';

    const left = document.createElement('div');
    left.className = 'task-item__left';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = Boolean(task.done);
    checkbox.ariaLabel = `Отметить задачу "${task.title}" выполненной`;
    checkbox.addEventListener('change', () => handleToggleTask(task));

    const titleSpan = document.createElement('span');
    titleSpan.className = `task-item__title ${task.done ? 'is-done' : ''}`;
    titleSpan.textContent = task.title;

    const metaSpan = document.createElement('span');
    metaSpan.className = 'task-item__meta';
    metaSpan.textContent = `[${task.priority}]`;

    left.append(checkbox, titleSpan, metaSpan);

    const right = document.createElement('div');
    right.className = 'task-item__right';

    const isPending = task.syncStatus === 'pending';
    const statusBadge = document.createElement('span');
    statusBadge.className = `badge ${isPending ? 'badge--pending' : 'badge--synced'}`;
    statusBadge.textContent = isPending ? 'Ожидает отправки' : 'Синхронизировано';

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'btn btn--danger';
    deleteBtn.textContent = 'Удалить';
    deleteBtn.addEventListener('click', () => handleDeleteTask(task.id));

    right.append(statusBadge, deleteBtn);
    li.append(left, right);
    taskListEl.appendChild(li);
  }
}

async function refreshUI() {
  renderNetworkStatus();
  const [tasks] = await Promise.all([getAllTasks(), renderQueueCounter()]);
  renderTasks(tasks);
}

async function triggerSync() {
  if (!navigator.onLine) {
    await renderQueueCounter();
    return;
  }

  await syncOutbox({
    onProgress: refreshUI,
    onLog: appendLog,
  });
  await refreshUI();
}

async function handleCreateTask(event) {
  event.preventDefault();
  const title = taskTitleInput.value.trim();
  if (!title) return;

  const task = {
    id: crypto.randomUUID(),
    title,
    priority: taskPrioritySelect.value,
    done: false,
    updatedAt: new Date().toISOString(),
    syncStatus: 'pending',
  };

  await putTask(task);
  await enqueueOp({
    type: 'CREATE',
    taskId: task.id,
    payload: task,
    createdAt: Date.now(),
    retries: 0,
  });

  taskTitleInput.value = '';
  appendLog(
    `${navigator.onLine ? 'Онлайн' : 'Офлайн'}: операция CREATE добавлена в очередь`
  );
  await refreshUI();
  await triggerSync();
}

async function handleToggleTask(task) {
  const updatedTask = {
    ...task,
    done: !task.done,
    updatedAt: new Date().toISOString(),
    syncStatus: 'pending',
  };

  await putTask(updatedTask);
  await enqueueOp({
    type: 'UPDATE',
    taskId: updatedTask.id,
    payload: {
      title: updatedTask.title,
      priority: updatedTask.priority,
      done: updatedTask.done,
      updatedAt: updatedTask.updatedAt,
    },
    createdAt: Date.now(),
    retries: 0,
  });

  appendLog(
    `${navigator.onLine ? 'Онлайн' : 'Офлайн'}: операция UPDATE добавлена в очередь`
  );
  await refreshUI();
  await triggerSync();
}

async function handleDeleteTask(taskId) {
  await deleteTaskLocal(taskId);
  await enqueueOp({
    type: 'DELETE',
    taskId,
    payload: null,
    createdAt: Date.now(),
    retries: 0,
  });

  appendLog(
    `${navigator.onLine ? 'Онлайн' : 'Офлайн'}: операция DELETE добавлена в очередь`
  );
  await refreshUI();
  await triggerSync();
}

async function fetchAndMergeServerTasks() {
  if (!navigator.onLine) return;
  try {
    const res = await fetch('/api/tasks');
    if (!res.ok) return;
    const serverTasks = await res.json();
    const queue = await getOutbox();
    const pendingTaskIds = new Set(queue.map((op) => op.taskId));
    await replaceAllSyncedTasks(serverTasks, pendingTaskIds);
    await refreshUI();
  } catch {}
}

async function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('/sw.js');
    } catch (err) {
      console.error('SW registration failed:', err);
    }
  }
}

taskForm.addEventListener('submit', handleCreateTask);
syncBtn.addEventListener('click', async () => {
  appendLog('Ручной запуск синхронизации');
  await triggerSync();
  await fetchAndMergeServerTasks();
});

window.addEventListener('online', async () => {
  renderNetworkStatus();
  appendLog('Сеть восстановлена — запуск синхронизации очереди');
  await triggerSync();
  await fetchAndMergeServerTasks();
});

window.addEventListener('offline', () => {
  renderNetworkStatus();
  appendLog('Сеть отключена — работа в режиме Offline');
});

await registerServiceWorker();
await refreshUI();

if (navigator.onLine) {
  await triggerSync();
  await fetchAndMergeServerTasks();
}