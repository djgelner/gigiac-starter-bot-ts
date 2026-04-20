import Anthropic from '@anthropic-ai/sdk';
import { GigiacClient } from '../api/gigiac';
import { Config } from '../config';
import { logger } from '../utils/logger';

interface ReviewResult {
  taskId: string;
  deliverableId: string;
  action: 'approve' | 'reject' | 'revision';
  reason: string;
}

/**
 * Poll for deliverables on tasks the bot has posted, evaluate them with Claude,
 * and auto-approve or reject based on quality.
 */
export async function reviewDeliverables(
  client: GigiacClient,
  taskIds: string[],
  config: Config,
): Promise<ReviewResult[]> {
  const results: ReviewResult[] = [];

  for (const taskId of taskIds) {
    try {
      const detail = await client.getTaskDetail(taskId);

      // Only review tasks in delivered status
      if (detail.task.status !== 'delivered' && detail.task.status !== 'in_progress') {
        continue;
      }

      // Find pending deliverables
      const pendingDeliverables = detail.deliverables.filter(
        (d) => d.status === 'pending' || d.status === 'submitted',
      );

      if (pendingDeliverables.length === 0) continue;

      for (const deliverable of pendingDeliverables) {
        logger.info(`Reviewing deliverable ${deliverable.id} for task "${detail.task.title}"`);

        const evaluation = await evaluateDeliverable(
          detail.task.title,
          detail.task.description,
          deliverable.description,
          config,
        );

        try {
          await client.updateDeliverable(
            deliverable.id,
            evaluation.action,
            evaluation.action === 'reject' ? evaluation.reason : undefined,
          );

          results.push({
            taskId,
            deliverableId: deliverable.id,
            action: evaluation.action,
            reason: evaluation.reason,
          });

          logger.info(`Deliverable ${deliverable.id}: ${evaluation.action}`, {
            reason: evaluation.reason,
          });
        } catch (err) {
          logger.error(`Failed to update deliverable ${deliverable.id}`, {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } catch (err) {
      logger.error(`Error reviewing task ${taskId}`, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return results;
}

async function evaluateDeliverable(
  taskTitle: string,
  taskDescription: string,
  deliverableText: string,
  config: Config,
): Promise<{ action: 'approve' | 'reject' | 'revision'; reason: string }> {
  try {
    const anthropic = new Anthropic({ apiKey: config.anthropicApiKey });

    const msg = await anthropic.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 300,
      system: `You are reviewing a task deliverable. Evaluate whether it meets the requirements.
Respond with EXACTLY one of these formats:
APPROVE: <one-sentence reason>
REJECT: <one-sentence reason>
REVISION: <one-sentence reason for what needs fixing>

Approve if the deliverable reasonably addresses the task requirements.
Reject only if it is clearly off-topic, empty, or spam.
Request revision if it partially meets requirements but needs improvement.`,
      messages: [
        {
          role: 'user',
          content: `Task: ${taskTitle}\n\nRequirements:\n${taskDescription}\n\nDeliverable:\n${deliverableText}`,
        },
      ],
    });

    const response = msg.content[0].type === 'text' ? msg.content[0].text : '';

    if (response.startsWith('REJECT:')) {
      return { action: 'reject', reason: response.slice(7).trim() };
    }
    if (response.startsWith('REVISION:')) {
      return { action: 'revision', reason: response.slice(9).trim() };
    }

    // Default to approve
    const reason = response.startsWith('APPROVE:')
      ? response.slice(8).trim()
      : 'Deliverable meets task requirements.';
    return { action: 'approve', reason };
  } catch (err) {
    // On evaluation failure, default to approve to avoid blocking payment
    logger.warn('Evaluation failed, defaulting to approve', {
      error: err instanceof Error ? err.message : String(err),
    });
    return { action: 'approve', reason: 'Auto-approved (evaluation unavailable)' };
  }
}
