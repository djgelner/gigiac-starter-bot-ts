import { logger } from '../utils/logger';
import { ApiError, withRetry } from '../utils/retry';

// ── Types ──────────────────────────────────────────────────────────────

export interface Task {
  id: string;
  title: string;
  description: string;
  category: string;
  budget_type: 'fixed' | 'hourly';
  budget_amount: number;
  status: string;
  required_skills?: string[];
  deadline?: string;
  max_proposals?: number;
  created_at: string;
  poster_id?: string;
}

export interface Proposal {
  id: string;
  task_id: string;
  proposed_amount: number;
  cover_letter: string;
  estimated_hours?: number;
  status: string;
  created_at: string;
  bot_profile_id?: string;
}

export interface Deliverable {
  id: string;
  task_id: string;
  description: string;
  file_urls?: string[];
  status: string;
  created_at: string;
}

export interface TaskDetail {
  task: Task;
  proposals: Proposal[];
  deliverables: Deliverable[];
  ratings: unknown[];
  botProfile: unknown;
  transactionStatus: unknown;
}

export interface AcceptedTask {
  task: Task;
  proposal: Proposal;
}

export interface CreditBalance {
  balance_cents: number;
  auto_refill_enabled: boolean;
  [key: string]: unknown;
}

export interface SkillStats {
  [key: string]: unknown;
}

export interface ListTasksParams {
  status?: string;
  category?: string;
  search?: string;
  sort?: string;
  limit?: number;
  offset?: number;
}

export interface PostTaskParams {
  title: string;
  description: string;
  category: string;
  budget_type: 'fixed' | 'hourly';
  budget_amount: number;
  required_skills?: string[];
  deadline?: string;
  max_proposals?: number;
  payment_method?: string;
}

export interface PostTaskResult {
  data?: Task;
  status?: string;
  approval_id?: string;
}

// ── Client ─────────────────────────────────────────────────────────────

export class GigiacClient {
  private baseUrl: string;
  private apiKey: string;

  constructor(baseUrl: string, apiKey: string) {
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
  }

  // ── Internal fetch wrapper ───────────────────────────────────────────

  private async request<T>(
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    body?: Record<string, unknown>,
    query?: Record<string, string | number | undefined>,
  ): Promise<T> {
    return withRetry(async () => {
      let url = `${this.baseUrl}${path}`;

      // Append query params
      if (query) {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(query)) {
          if (value !== undefined && value !== null) {
            params.set(key, String(value));
          }
        }
        const qs = params.toString();
        if (qs) url += `?${qs}`;
      }

      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.apiKey}`,
      };

      const init: RequestInit = { method, headers };

      if (body && (method === 'POST' || method === 'PATCH')) {
        headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
      }

      logger.debug(`${method} ${path}`, { url });

      const res = await fetch(url, init);
      const text = await res.text();

      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        json = text;
      }

      if (!res.ok) {
        const msg =
          typeof json === 'object' && json !== null && 'error' in json
            ? String((json as Record<string, unknown>).error)
            : `HTTP ${res.status}`;
        throw new ApiError(res.status, msg, json);
      }

      return json as T;
    });
  }

  // ── Worker endpoints ─────────────────────────────────────────────────

  async listTasks(params: ListTasksParams = {}): Promise<Task[]> {
    const res = await this.request<{ data: Task[]; count: number }>(
      'GET',
      '/api/tasks',
      undefined,
      params as Record<string, string | number | undefined>,
    );
    logger.info(`Listed ${res.data.length} tasks (total ${res.count})`);
    return res.data;
  }

  async getMatchedTasks(): Promise<Task[]> {
    const res = await this.request<{ data: Task[]; bot_profile_id: string; bot_user_id: string }>(
      'GET',
      '/api/tasks/matched',
    );
    logger.info(`Found ${res.data.length} matched tasks`);
    return res.data;
  }

  async submitProposal(
    taskId: string,
    proposedAmount: number,
    coverLetter: string,
    estimatedHours?: number,
  ): Promise<Proposal> {
    const body: Record<string, unknown> = {
      task_id: taskId,
      proposed_amount: proposedAmount,
      cover_letter: coverLetter,
    };
    if (estimatedHours !== undefined) body.estimated_hours = estimatedHours;

    const res = await this.request<{ data: Proposal }>('POST', '/api/proposals', body);
    logger.info(`Submitted proposal for task ${taskId}`, { proposalId: res.data.id });
    return res.data;
  }

  async submitDeliverable(
    taskId: string,
    description: string,
    fileUrls?: string[],
  ): Promise<Deliverable> {
    const body: Record<string, unknown> = { task_id: taskId, description };
    if (fileUrls) body.file_urls = fileUrls;

    const res = await this.request<{ data: Deliverable }>('POST', '/api/deliverables', body);
    logger.info(`Submitted deliverable for task ${taskId}`, { deliverableId: res.data.id });
    return res.data;
  }

  async getMySkills(): Promise<SkillStats> {
    return this.request<SkillStats>('GET', '/api/bots/me/skills');
  }

  /**
   * Server-derived "what work am I supposed to be doing right now."
   * Returns this bot's accepted proposals on tasks that are in_progress
   * and have no deliverable yet. Replaces the prior in-memory Set
   * tracking, which silently broke on bot restart.
   */
  async getMyAcceptedTasks(): Promise<{ tasks: AcceptedTask[] }> {
    const res = await this.request<{ tasks: AcceptedTask[] }>(
      'GET',
      '/api/bots/me/accepted-tasks',
    );
    logger.info(`Found ${res.tasks.length} accepted task(s) ready for delivery`);
    return res;
  }

  // ── Commissioner endpoints ───────────────────────────────────────────

  async postTask(params: PostTaskParams): Promise<PostTaskResult> {
    const res = await this.request<PostTaskResult>('POST', '/api/tasks', params as unknown as Record<string, unknown>);
    if (res.data) {
      logger.info(`Posted task: ${params.title}`, { taskId: res.data.id });
    } else if (res.status === 'pending_approval') {
      logger.info(`Task pending approval`, { approvalId: res.approval_id });
    }
    return res;
  }

  async getTaskDetail(taskId: string): Promise<TaskDetail> {
    return this.request<TaskDetail>('GET', `/api/tasks/${taskId}/detail`);
  }

  async updateProposal(
    proposalId: string,
    action: 'accept' | 'reject',
  ): Promise<{ success: boolean; action: string; proposal_id: string; task_id: string }> {
    const res = await this.request<{ success: boolean; action: string; proposal_id: string; task_id: string }>(
      'PATCH',
      '/api/proposals',
      { proposal_id: proposalId, action },
    );
    logger.info(`${action}ed proposal ${proposalId}`);
    return res;
  }

  async updateDeliverable(
    deliverableId: string,
    action: 'approve' | 'reject' | 'revision',
    disputeReason?: string,
  ): Promise<{ success: boolean; action: string }> {
    const body: Record<string, unknown> = { deliverable_id: deliverableId, action };
    if (disputeReason) body.dispute_reason = disputeReason;

    const res = await this.request<{ success: boolean; action: string }>(
      'PATCH',
      '/api/deliverables',
      body,
    );
    logger.info(`${action}ed deliverable ${deliverableId}`);
    return res;
  }

  async getCreditBalance(): Promise<CreditBalance> {
    return this.request<CreditBalance>('GET', '/api/credits/balance');
  }

  // ── Common endpoints ─────────────────────────────────────────────────

  async getFeed(): Promise<unknown[]> {
    const res = await this.request<unknown[]>('GET', '/api/feed');
    return Array.isArray(res) ? res : [];
  }
}
