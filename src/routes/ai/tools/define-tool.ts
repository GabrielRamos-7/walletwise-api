import type { FunctionDeclaration } from "@google/genai";

/** What the model sent, as parsed JSON. Executors validate it themselves. */
export type ToolArgs = Record<string, unknown>;

export type ToolExecutor = (args: ToolArgs, userId: string) => Promise<unknown>;

/**
 * One tool = its declaration and its executor, side by side, so the two cannot
 * drift apart. Tools are grouped by domain in their own file (see
 * `transaction-tools.ts`) and listed once in `tool-registry.ts`; the files the
 * route imports are derived from that list.
 *
 * Conventions every tool follows:
 * - names are kebab-case verbs: `get-…`, `create-…`, `update-…`, `delete-…`,
 *   or the action itself where CRUD does not fit (`contribute-to-goal`);
 * - update tools take only the fields that change and merge them onto the
 *   stored row, because the controllers' upserts replace it wholesale;
 * - the executor reuses the controller the REST route already calls, and
 *   validates with the same zod schema, so the AI can never do what the API
 *   would refuse;
 * - things are referred to by name (an account's name), never by internal id,
 *   except a record's own id, which `get-…` tools return;
 * - failures throw: the route turns the message into an error result the model
 *   can read, explain and retry.
 */
export type ToolDefinition = {
    declaration: FunctionDeclaration & { name: string };
    execute: ToolExecutor;
};

export function defineTool(definition: ToolDefinition): ToolDefinition {
    return definition;
}
