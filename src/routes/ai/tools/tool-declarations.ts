import { tools } from "./tool-registry";

/**
 * The tools as the Interactions API takes them in `tools`. The declarations
 * themselves live next to their executors, in the per-domain tool files;
 * `parametersJsonSchema` is plain JSON Schema, which is what a function
 * tool's `parameters` is.
 */
export const interactionTools = tools.map(({ declaration }) => ({
    type: "function" as const,
    name: declaration.name,
    description: declaration.description,
    parameters: declaration.parametersJsonSchema,
}));
