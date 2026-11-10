import type { RecurrenceFrequency } from "@generated/prisma/enums";

const MONTHS_PER_PERIOD: Record<RecurrenceFrequency, number> = {
    MONTHLY: 1,
    ANNUALLY: 12,
};

/**
 * A runaway guard for the occurrence walk: a century of monthly occurrences.
 * Nothing legitimate gets near it.
 */
const MAX_OCCURRENCES = 1200;

export type Schedule = {
    frequency: RecurrenceFrequency;
    dayOfMonth: number;
    startDate: Date;
    endDate: Date | null;
    lastGeneratedDate: Date | null;
};

/**
 * Transaction dates are stored as UTC midnight - that is what a bare
 * "YYYY-MM-DD" coerces to - so every date here is built and read in UTC.
 */
export function dayOfMonthOf(date: Date): number {
    return date.getUTCDate();
}

/**
 * Occurrence `n` (0 = the first). The day is clamped to the month's length,
 * and clamping never carries over: a rule on the 31st is back on the 31st in
 * March after landing on the 28th in February.
 */
export function occurrenceDate(schedule: Schedule, n: number): Date {
    const year = schedule.startDate.getUTCFullYear();
    // Date.UTC rolls a month index past 11 into the following years.
    const month =
        schedule.startDate.getUTCMonth() + n * MONTHS_PER_PERIOD[schedule.frequency];
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

    return new Date(Date.UTC(year, month, Math.min(schedule.dayOfMonth, lastDay)));
}

/** Occurrences not generated yet, oldest first, up to endDate. */
function* pendingOccurrences(schedule: Schedule) {
    for (let n = 0; n < MAX_OCCURRENCES; n++) {
        const date = occurrenceDate(schedule, n);

        if (schedule.endDate && date > schedule.endDate) return;
        if (schedule.lastGeneratedDate && date <= schedule.lastGeneratedDate) continue;

        yield date;
    }
}

/**
 * Every occurrence in [from, to), generated or not - the rule's own calendar,
 * independent of the sync cursor.
 */
export function occurrencesBetween(schedule: Schedule, from: Date, to: Date): Date[] {
    const found: Date[] = [];

    for (let n = 0; n < MAX_OCCURRENCES; n++) {
        const date = occurrenceDate(schedule, n);

        if (date >= to || (schedule.endDate && date > schedule.endDate)) break;
        if (date >= from) found.push(date);
    }

    return found;
}

/** The latest occurrence strictly before `date`, ignoring the cursor. */
export function lastOccurrenceBefore(schedule: Schedule, date: Date): Date | null {
    let last: Date | null = null;

    for (let n = 0; n < MAX_OCCURRENCES; n++) {
        const occurrence = occurrenceDate(schedule, n);

        if (occurrence >= date || (schedule.endDate && occurrence > schedule.endDate)) break;
        last = occurrence;
    }

    return last;
}

/**
 * Every occurrence that has come due and has not been turned into a row.
 * `today` is a stored-style date (UTC midnight), not an instant.
 */
export function dueOccurrences(schedule: Schedule, today: Date): Date[] {
    const due: Date[] = [];

    for (const date of pendingOccurrences(schedule)) {
        if (date > today) break;
        due.push(date);
    }

    return due;
}

/** The next occurrence still to be generated, or null once past endDate. */
export function nextOccurrence(schedule: Schedule): Date | null {
    return pendingOccurrences(schedule).next().value ?? null;
}
