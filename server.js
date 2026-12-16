import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT || 8000;
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'tasks.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

const app = express();
app.use(express.json());
app.use(express.static(PUBLIC_DIR));

async function ensureStorage() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    await fs.access(DATA_FILE);
  } catch {
    await fs.writeFile(DATA_FILE, '[]\n', 'utf-8');
  }
}

async function readTasks() {
  await ensureStorage();
  const raw = await fs.readFile(DATA_FILE, 'utf-8');
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [];
}

async function writeTasks(tasks) {
  await ensureStorage();
  await fs.writeFile(DATA_FILE, `${JSON.stringify(tasks, null, 2)}\n`, 'utf-8');
}

app.get('/api/tasks', async (_req, res) => {
  try {
    const tasks = await readTasks();
    res.json(tasks);
  } catch (err) {
    console.error('GET /api/tasks error:', err);
    res.status(500).json({ error: 'Failed to read tasks' });
  }
});

app.post('/api/tasks', async (req, res) => {
  try {
    const { id, title, priority = 'medium', done = false, updatedAt } = req.body ?? {};
    if (!id || typeof title !== 'string' || !title.trim()) { return res.status(400).json({ error: 'Fields "id" and non-empty "title" are required' }) }

    const tasks = await readTasks();
    const existing = tasks.find((item) => item.id === id);

    if (existing) return res.status(200).json(existing);

    const newTask = {
      id,
      title: title.trim(),
      priority: ['low', 'medium', 'high'].includes(priority) ? priority : 'medium',
      done: Boolean(done),
      updatedAt: updatedAt || new Date().toISOString(),
    };

    tasks.push(newTask);
    await writeTasks(tasks);
    return res.status(201).json(newTask);
  } catch (err) {
    console.error('POST /api/tasks error:', err);
    res.status(500).json({ error: 'Failed to create task' });
  }
});

app.patch('/api/tasks/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { title, priority, done, updatedAt } = req.body ?? {};

    const tasks = await readTasks();
    const index = tasks.findIndex((item) => item.id === id);

    if (index === -1) return res.status(404).json({ error: 'Task not found' })

    const current = tasks[index];
    const updatedTask = {
      ...current,
      ...(typeof title === 'string' && title.trim() ? { title: title.trim() } : {}),
      ...(typeof priority === 'string' && ['low', 'medium', 'high'].includes(priority)
        ? { priority }
        : {}),
      ...(typeof done === 'boolean' ? { done } : {}),
      updatedAt: updatedAt || new Date().toISOString(),
    };

    tasks[index] = updatedTask;
    await writeTasks(tasks);
    return res.status(200).json(updatedTask);
  } catch (err) {
    console.error('PATCH /api/tasks/:id error:', err);
    res.status(500).json({ error: 'Failed to update task' });
  }
});

app.delete('/api/tasks/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const tasks = await readTasks();
    const filtered = tasks.filter((item) => item.id !== id);

    if (filtered.length !== tasks.length) { await writeTasks(filtered) }

    return res.status(204).send();
  } catch (err) {
    console.error('DELETE /api/tasks/:id error:', err);
    res.status(500).json({ error: 'Failed to delete task' });
  }
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});