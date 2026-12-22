/**
 * SM-2 Spaced Repetition Algorithm (Anki-compatible)
 * Ratings:
 *  1 = Again (忘记)
 *  2 = Hard  (困难)
 *  3 = Good  (记得)
 *  4 = Easy  (太简单)
 */

export function calculateSM2(card, rating, nowMs = Date.now()) {
  const qualityMap = { 1: 1, 2: 3, 3: 4, 4: 5 };
  const q = qualityMap[rating] ?? 4;

  let repetitions = Number(card.repetitions || 0);
  let intervalDays = Number(card.interval_days || 0);
  let easeFactor = Number(card.ease_factor || 2.5);

  if (rating === 1) {
    // Forgot: reset repetitions, review again in 10 minutes
    repetitions = 0;
    intervalDays = 0;
    easeFactor = Math.max(1.3, easeFactor - 0.2);
    const nextReviewAt = nowMs + 10 * 60 * 1000;
    return {
      repetitions,
      interval_days: intervalDays,
      ease_factor: round2(easeFactor),
      next_review_at: nextReviewAt,
      status: 'learning',
      preview_label: '10 分钟后'
    };
  }

  // Update ease factor per SM-2 formula
  easeFactor = easeFactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  if (easeFactor < 1.3) easeFactor = 1.3;

  if (repetitions === 0) {
    if (rating === 2) intervalDays = 0.5; // 12 hours
    else if (rating === 3) intervalDays = 1; // 1 day
    else intervalDays = 4; // Easy: 4 days
  } else if (repetitions === 1) {
    if (rating === 2) intervalDays = Math.max(1, Math.round(intervalDays * 1.2));
    else if (rating === 3) intervalDays = 6;
    else intervalDays = 10;
  } else {
    if (rating === 2) {
      intervalDays = Math.max(1, Math.round(intervalDays * 1.2));
    } else if (rating === 3) {
      intervalDays = Math.max(1, Math.round(intervalDays * easeFactor));
    } else {
      intervalDays = Math.max(2, Math.round(intervalDays * easeFactor * 1.3));
    }
  }

  repetitions += 1;
  const nextReviewAt = nowMs + Math.round(intervalDays * 24 * 60 * 60 * 1000);
  const status = intervalDays >= 21 ? 'mastered' : 'learning';

  return {
    repetitions,
    interval_days: intervalDays,
    ease_factor: round2(easeFactor),
    next_review_at: nextReviewAt,
    status,
    preview_label: formatInterval(intervalDays)
  };
}

export function getRatingPreviews(card, nowMs = Date.now()) {
  return {
    1: calculateSM2(card, 1, nowMs).preview_label,
    2: calculateSM2(card, 2, nowMs).preview_label,
    3: calculateSM2(card, 3, nowMs).preview_label,
    4: calculateSM2(card, 4, nowMs).preview_label
  };
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

export function formatInterval(days) {
  if (days <= 0) return '10 分钟后';
  if (days < 1) return `${Math.round(days * 24)} 小时后`;
  if (days < 30) return `${Math.round(days)} 天后`;
  if (days < 365) return `${(days / 30).toFixed(1)} 个月后`;
  return `${(days / 365).toFixed(1)} 年后`;
}
