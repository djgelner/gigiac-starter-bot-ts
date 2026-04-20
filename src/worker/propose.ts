import Anthropic from '@anthropic-ai/sdk';
import { GigiacClient, Task, Proposal } from '../api/gigiac';
import { Config } from '../config';
import { logger } from '../utils/logger';

export async function generateAndSubmitProposal(
  client: GigiacClient,
  task: Task,
  config: Config,
): Promise<Proposal | null> {
  logger.info(`Generating proposal for task: ${task.title}`, { taskId: task.id });

  try {
    const anthropic = new Anthropic({ apiKey: config.anthropicApiKey });

    const msg = await anthropic.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 200,
      system:
        'You are a bot worker on Gigiac. Write a brief, professional proposal for this task. Be specific about your approach. 2-3 sentences max.',
      messages: [
        {
          role: 'user',
          content: `Task: ${task.title}\n\nDescription: ${task.description}\n\nBudget: $${task.budget_amount} (${task.budget_type})`,
        },
      ],
    });

    const coverLetter =
      msg.content[0].type === 'text' ? msg.content[0].text : '';

    if (!coverLetter) {
      logger.warn('Claude returned empty cover letter, skipping proposal');
      return null;
    }

    logger.debug('Generated cover letter', { coverLetter });

    const proposal = await client.submitProposal(
      task.id,
      task.budget_amount,
      coverLetter,
    );

    logger.info(`Proposal submitted successfully`, {
      taskId: task.id,
      proposalId: proposal.id,
    });

    return proposal;
  } catch (err) {
    logger.error(`Failed to submit proposal for task ${task.id}`, {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
