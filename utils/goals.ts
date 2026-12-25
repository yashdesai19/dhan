// Goal maths (spec §6: ₹98,000 saved across 3 goals, ₹2,52,000 to go).
import type { Goal, Rupees } from '@/types/domain';
import { daysBetween, monthsUntil } from './dates';
import { inr, percent } from './format';

export type GoalStatus = 'onTrack' | 'behind' | 'done';

export interface GoalProgress {
  saved: Rupees;
  left: Rupees;
  pct: number;
  monthsLeft: number;
  /** Rupees a month needed to hit the target date. */
  monthly: Rupees;
  status: GoalStatus;
  /** Its date has passed and there is still some to save. */
  overdue: boolean;
  /** Row pill copy: "Behind", "On track", or "₹12,500/mo". */
  pill: string;
}

export function goalSaved(goal: Goal): Rupees {
  return goal.contributions.reduce((s, c) => s + c.amount, 0);
}

export function goalProgress(goal: Goal, today: string): GoalProgress {
  const saved = goalSaved(goal);
  const left = Math.max(0, goal.target - saved);
  // 100% is for a goal that is reached, not one that is ₹20 short of it
  const pct = left > 0 ? Math.min(99, percent(saved, goal.target)) : percent(saved, goal.target);
  const monthsLeft = Math.max(1, monthsUntil(today, goal.targetDate));
  const monthly = Math.round(left / monthsLeft);
  const span = Math.max(1, daysBetween(goal.createdAt, goal.targetDate));
  const elapsed = Math.min(span, Math.max(0, daysBetween(goal.createdAt, today)));
  const expected = (goal.target * elapsed) / span;
  const status: GoalStatus = left === 0 ? 'done' : saved >= expected ? 'onTrack' : 'behind';
  const pill =
    status === 'done'
      ? 'Done'
      : status === 'behind'
        ? 'Behind'
        : pct >= 50
          ? 'On track'
          : `${inr(monthly)}/mo`;
  const overdue = left > 0 && goal.targetDate < today;
  return { saved, left, pct, monthsLeft, monthly, status, overdue, pill };
}

export function goalsTotals(goals: readonly Goal[]): { saved: Rupees; left: Rupees; count: number } {
  let saved = 0;
  let left = 0;
  for (const g of goals) {
    const s = goalSaved(g);
    saved += s;
    left += Math.max(0, g.target - s);
  }
  return { saved, left, count: goals.length };
}
