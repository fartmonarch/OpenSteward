import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface WorkspaceRow {
  id: string;
  name: string;
  system_prompt: string;
  created_at: string;
}

export interface SessionRow {
  id: string;
  workspace_id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface MessageRow {
  id: string;
  session_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  token_estimate: number;
  created_at: string;
}

export interface MemoryRow {
  id: string;
  workspace_id: string;
  kind: 'preference' | 'fact' | 'rule';
  content: string;
  priority: number;
  created_at: string;
}

export class StewardDB {
  public readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
    this.ensureDefaultWorkspace();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        system_prompt TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        title TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
        content TEXT NOT NULL,
        token_estimate INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_messages_session_created
        ON messages(session_id, created_at);

      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('preference', 'fact', 'rule')),
        content TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 50,
        created_at TEXT NOT NULL,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_memories_workspace_priority
        ON memories(workspace_id, priority DESC);

      CREATE TABLE IF NOT EXISTS tool_invocations (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        turn_id TEXT NOT NULL,
        tool_call_id TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        risk_level TEXT NOT NULL CHECK (risk_level IN ('low', 'high')),
        args_json TEXT NOT NULL,
        args_hash TEXT NOT NULL,
        status TEXT NOT NULL CHECK (
          status IN ('pending_approval', 'approved', 'rejected', 'completed', 'failed')
        ),
        approval_note TEXT,
        approved_args_hash TEXT,
        result_json TEXT,
        error_text TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(turn_id, tool_call_id, args_hash),
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_tool_invocations_status
        ON tool_invocations(status, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_tool_invocations_session
        ON tool_invocations(session_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS structured_memories (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        category TEXT NOT NULL CHECK (category IN ('fact', 'decision', 'lesson', 'todo')),
        content TEXT NOT NULL,
        source_session_id TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        expires_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_structured_memories_ws_cat
        ON structured_memories(workspace_id, category, updated_at DESC);

      CREATE TABLE IF NOT EXISTS memory_snapshots (
        turn_id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        query_text TEXT NOT NULL,
        entries_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS memory_grants (
        id TEXT PRIMARY KEY,
        entry_id TEXT NOT NULL,
        granted_version INTEGER NOT NULL,
        target_workspace_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active', 'stale', 'revoked')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(entry_id, target_workspace_id),
        FOREIGN KEY (entry_id) REFERENCES structured_memories(id) ON DELETE CASCADE
      );
    `);
  }

  private ensureDefaultWorkspace(): void {
    const existing = this.db
      .prepare('SELECT id FROM workspaces WHERE id = ?')
      .get('default') as { id: string } | undefined;

    if (!existing) {
      const now = new Date().toISOString();
      this.db
        .prepare(
          'INSERT INTO workspaces (id, name, system_prompt, created_at) VALUES (?, ?, ?, ?)',
        )
        .run(
          'default',
          'Home Workspace',
          '你是 OpenSteward，一个严谨、透明、注重安全边界的个人 AI 助理。回答请简洁清晰。',
          now,
        );
    }

    const defaultSession = this.db
      .prepare('SELECT id FROM sessions WHERE id = ?')
      .get('default-session') as { id: string } | undefined;

    if (!defaultSession) {
      const now = new Date().toISOString();
      this.db
        .prepare(
          'INSERT INTO sessions (id, workspace_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run('default-session', 'default', '默认会话', now, now);
    }
  }

  getWorkspace(id: string): WorkspaceRow | undefined {
    return this.db
      .prepare('SELECT * FROM workspaces WHERE id = ?')
      .get(id) as WorkspaceRow | undefined;
  }

  listSessions(workspaceId = 'default'): SessionRow[] {
    return this.db
      .prepare(
        'SELECT * FROM sessions WHERE workspace_id = ? ORDER BY updated_at DESC',
      )
      .all(workspaceId) as unknown as SessionRow[];
  }

  getSession(sessionId: string): SessionRow | undefined {
    return this.db
      .prepare('SELECT * FROM sessions WHERE id = ?')
      .get(sessionId) as SessionRow | undefined;
  }

  createSession(id: string, workspaceId: string, title: string): SessionRow {
    const now = new Date().toISOString();
    this.db
      .prepare(
        'INSERT INTO sessions (id, workspace_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, workspaceId, title, now, now);
    return { id, workspace_id: workspaceId, title, created_at: now, updated_at: now };
  }

  appendMessage(msg: Omit<MessageRow, 'created_at'> & { created_at?: string }): MessageRow {
    const createdAt = msg.created_at ?? new Date().toISOString();
    this.db
      .prepare(
        'INSERT INTO messages (id, session_id, role, content, token_estimate, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(msg.id, msg.session_id, msg.role, msg.content, msg.token_estimate, createdAt);
    this.db
      .prepare('UPDATE sessions SET updated_at = ? WHERE id = ?')
      .run(createdAt, msg.session_id);
    return { ...msg, created_at: createdAt };
  }

  listMessages(sessionId: string): MessageRow[] {
    return this.db
      .prepare(
        'SELECT * FROM messages WHERE session_id = ? ORDER BY created_at ASC, rowid ASC',
      )
      .all(sessionId) as unknown as MessageRow[];
  }

  close(): void {
    this.db.close();
  }
}
