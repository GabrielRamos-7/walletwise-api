import { prisma } from "../../../lib/prisma";
import { NotFoundError } from "../../errors";
import type { GoalBody } from "../../schemas";
import { assertUpsertAllowed } from "../shared/shared";

// Reading goals lives in ./get-goals.ts - both GETs derive the same schedule
// figures, so they share their helpers rather than this file's write paths.

export function createGoal(input: GoalBody, userId: string) {
    return prisma.goals.create({
        data: { ...input, userId },
    });
}

export async function upsertGoal(id: string, input: GoalBody, userId: string) {
    const existed = await assertUpsertAllowed(
        (rowId) =>
            prisma.goals.findUnique({
                where: { id: rowId },
                select: { userId: true },
            }),
        id,
        userId,
        "Goal not found"
    );

    const goal = await prisma.goals.upsert({
        where: { id },
        update: input,
        create: { ...input, id, userId },
    });

    return { goal, created: !existed };
}

export async function deleteGoal(id: string, userId: string) {
    const { count } = await prisma.goals.deleteMany({
        where: { id, userId },
    });

    if (count === 0) throw new NotFoundError("Goal not found");
}
