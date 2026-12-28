import { prisma } from "../../../lib/prisma";
import { NotFoundError } from "../../errors";
import type { GoalBody } from "../../schemas";
import { assertUpsertAllowed } from "../shared/shared";
import { invalidate } from "../shared/cache";

// Reading goals lives in ./get-goals.ts - both GETs derive the same schedule
// figures, so they share their helpers rather than this file's write paths.

export async function createGoal(input: GoalBody, userId: string) {
    const goal = await prisma.goal.create({
        data: { ...input, userId },
    });
    await invalidate(userId, "goals");

    return goal;
}

export async function upsertGoal(id: string, input: GoalBody, userId: string) {
    const existed = await assertUpsertAllowed(
        (rowId) =>
            prisma.goal.findUnique({
                where: { id: rowId },
                select: { userId: true },
            }),
        id,
        userId,
        "Goal not found"
    );

    const goal = await prisma.goal.upsert({
        where: { id },
        update: input,
        create: { ...input, id, userId },
    });
    await invalidate(userId, "goals");

    return { goal, created: !existed };
}

export async function deleteGoal(id: string, userId: string) {
    const { count } = await prisma.goal.deleteMany({
        where: { id, userId },
    });

    if (count === 0) throw new NotFoundError("Goal not found");

    await invalidate(userId, "goals");
}
