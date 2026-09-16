/**
 * Test data for the goals endpoints.
 *
 * Every row uses a fixed, recognisable id (`5eed...`), so re-running this
 * updates the same rows instead of piling up duplicates, and `cleanup-goals.mts`
 * can delete exactly what was created and nothing else.
 *
 * Dates are relative to the moment it runs, not hard-coded, so the goals keep
 * landing in the branch they are meant to exercise however long from now it is.
 *
 *   npx tsx prisma/seed-goals.mts
 */
import { prisma } from "../lib/prisma";

const EMAIL = "gabrielrcarneiro@gmail.com";

const goalId = (n: number) =>
    `5eed0001-0000-4000-8000-${String(n).padStart(12, "0")}`;
const txId = (n: number) =>
    `5eed0002-0000-4000-8000-${String(n).padStart(12, "0")}`;

const now = new Date();
/** Same day-of-month, so the controller's whole-month counting is exact. */
const monthsOut = (n: number) =>
    new Date(now.getFullYear(), now.getMonth() + n, now.getDate());
const daysOut = (n: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);

type SeedGoal = {
    n: number;
    name: string;
    targetAmount: string;
    currentAmount: string;
    deadline: Date | null;
    createdAt: Date;
    status: "ACTIVE" | "COMPLETED" | "CANCELLED";
    /** Which branch of the controller this row is here to prove. */
    covers: string;
};

const goals: SeedGoal[] = [
    {
        n: 1,
        name: "Reserva de emergência",
        targetAmount: "12000",
        currentAmount: "4000",
        deadline: monthsOut(6),
        createdAt: monthsOut(-6),
        status: "ACTIVE",
        covers: "MONTHS time left; behind the planned pace (expected 7000, has 4000)",
    },
    {
        n: 2,
        name: "Viagem para a Europa",
        targetAmount: "5000",
        currentAmount: "4200",
        deadline: daysOut(14),
        createdAt: monthsOut(-8),
        status: "ACTIVE",
        covers: "WEEKS branch - under a month to the deadline",
    },
    {
        n: 3,
        name: "Notebook novo",
        targetAmount: "3000",
        currentAmount: "1800",
        deadline: daysOut(-27),
        createdAt: monthsOut(-4),
        status: "ACTIVE",
        covers: "overdue: negative days, required = the whole remainder",
    },
    {
        n: 4,
        name: "Aposentadoria",
        targetAmount: "100000",
        currentAmount: "15000",
        deadline: null,
        createdAt: monthsOut(-3),
        status: "ACTIVE",
        covers: "no deadline - every schedule figure is null",
    },
    {
        n: 5,
        name: "Fundo de estudos",
        targetAmount: "2000",
        currentAmount: "2400",
        deadline: monthsOut(3),
        createdAt: monthsOut(-7),
        status: "COMPLETED",
        covers: "overfunded: 120% complete, remaining floored at 0",
    },
    {
        n: 6,
        name: "Reforma da casa",
        targetAmount: "6000",
        currentAmount: "4000",
        deadline: monthsOut(3),
        createdAt: monthsOut(-3),
        status: "ACTIVE",
        covers: "exactly on track - expected to date equals currentAmount",
    },
];

/**
 * Contributions are INVESTMENT rather than EXPENSE on purpose: `balanceDelta`
 * treats INVESTMENT as balance-neutral, so seeding these cannot drift the
 * account balance away from the 23 transactions already there.
 */
const contributions: [goal: number, daysAgo: number, amount: string, method: string][] = [
    // Six on goal 1, so `take: 5` visibly truncates and ordering is testable.
    [1, 160, "800", "PIX"],
    [1, 130, "700", "BANK_TRANSFER"],
    [1, 100, "700", "PIX"],
    [1, 68, "600", "BANK_TRANSFER"],
    [1, 35, "600", "PIX"],
    [1, 6, "600", "PIX"],

    [2, 75, "1500", "BANK_TRANSFER"],
    [2, 45, "1500", "PIX"],
    [2, 12, "1200", "PIX"],

    [3, 110, "900", "PIX"],
    [3, 80, "900", "BANK_TRANSFER"],

    [6, 85, "1000", "BANK_TRANSFER"],
    [6, 55, "1000", "PIX"],
    [6, 25, "1000", "PIX"],
    [6, 3, "1000", "BANK_TRANSFER"],
];

const user = await prisma.user.findUnique({
    where: { email: EMAIL },
    select: { id: true, name: true },
});

if (!user) throw new Error(`No user with email ${EMAIL}`);

const account = await prisma.financialAccount.findFirst({
    where: { userId: user.id },
    select: { id: true, name: true },
});

if (!account) throw new Error(`${EMAIL} has no financial account to attach transactions to`);

console.log(`Seeding for ${user.name} <${EMAIL}>, account "${account.name}"\n`);

for (const goal of goals) {
    const data = {
        userId: user.id,
        name: goal.name,
        targetAmount: goal.targetAmount,
        currentAmount: goal.currentAmount,
        deadline: goal.deadline,
        status: goal.status,
        createdAt: goal.createdAt,
    };

    await prisma.goals.upsert({
        where: { id: goalId(goal.n) },
        update: data,
        create: { id: goalId(goal.n), ...data },
    });

    console.log(`  goal ${goal.n}  ${goal.name.padEnd(24)} ${goal.covers}`);
}

let n = 0;
for (const [goal, daysAgo, amount, paymentMethod] of contributions) {
    n += 1;
    const data = {
        userId: user.id,
        accountId: account.id,
        goalId: goalId(goal),
        name: `Aporte - ${goals.find((g) => g.n === goal)!.name}`,
        type: "INVESTMENT" as const,
        amount,
        category: "GOALS" as const,
        paymentMethod: paymentMethod as "PIX" | "BANK_TRANSFER",
        date: daysOut(-daysAgo),
    };

    await prisma.transaction.upsert({
        where: { id: txId(n) },
        update: data,
        create: { id: txId(n), ...data },
    });
}

console.log(`\n  ${goals.length} goals, ${n} linked transactions.`);
console.log("  Undo with: npx tsx prisma/cleanup-goals.mts");

await prisma.$disconnect();
