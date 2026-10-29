import type { ToolDefinition } from "./define-tool";
import { accountTools } from "./account-tools";
import { calendarTools } from "./calendar-tools";
import { goalTools } from "./goal-tools";
import { recurrentTransactionTools } from "./recurrent-transaction-tools";
import { transactionTools } from "./transaction-tools";

/**
 * Every tool the assistant can call. Adding a domain is one new file of
 * `defineTool(...)` definitions and one line here; the declarations the model
 * sees and the executors the route runs are both derived from this list.
 */
export const tools: ToolDefinition[] = [
    ...transactionTools,
    ...recurrentTransactionTools,
    ...accountTools,
    ...goalTools,
    ...calendarTools,
];

const names = tools.map((tool) => tool.declaration.name);
const duplicate = names.find((name, index) => names.indexOf(name) !== index);
if (duplicate) throw new Error(`Duplicate AI tool name: ${duplicate}`);
