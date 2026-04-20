import { GigiacClient } from '../api/gigiac';
import { logger } from '../utils/logger';

const LOW_BALANCE_CENTS = 2000;   // $20 warning threshold
const EMPTY_BALANCE_CENTS = 500;  // $5 critical threshold

export interface BalanceStatus {
  balanceCents: number;
  balanceDollars: string;
  isLow: boolean;
  isCritical: boolean;
  autoRefillEnabled: boolean;
}

/**
 * Check credit balance and spending status. Log warnings if low.
 */
export async function checkBalanceStatus(
  client: GigiacClient,
): Promise<BalanceStatus | null> {
  try {
    const balance = await client.getCreditBalance();

    const status: BalanceStatus = {
      balanceCents: balance.balance_cents,
      balanceDollars: (balance.balance_cents / 100).toFixed(2),
      isLow: balance.balance_cents < LOW_BALANCE_CENTS,
      isCritical: balance.balance_cents < EMPTY_BALANCE_CENTS,
      autoRefillEnabled: balance.auto_refill_enabled,
    };

    if (status.isCritical) {
      logger.error(`CRITICAL: Credit balance is $${status.balanceDollars}. Bot cannot post new tasks.`);
    } else if (status.isLow) {
      logger.warn(`Low credit balance: $${status.balanceDollars}. Consider adding credits.`);
    } else {
      logger.info(`Credit balance: $${status.balanceDollars}`);
    }

    if (!status.autoRefillEnabled && status.isLow) {
      logger.warn('Auto-refill is disabled. Enable it to avoid running out of credits.');
    }

    return status;
  } catch (err) {
    logger.error('Failed to check credit balance', {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
