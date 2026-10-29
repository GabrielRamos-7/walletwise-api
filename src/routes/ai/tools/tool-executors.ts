import type { ToolExecutor } from "./define-tool";
import { tools } from "./tool-registry";

/** Executors by tool name, for the route to dispatch a model's call to. */
export const toolExecutors: Record<string, ToolExecutor> = Object.fromEntries(
    tools.map((tool) => [tool.declaration.name, tool.execute])
);
