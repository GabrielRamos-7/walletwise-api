export class AppError extends Error {
    statusCode: number;

    constructor(message: string, statusCode: number) {
        super(message);
        this.statusCode = statusCode;
        this.name = this.constructor.name;
    }
}

export class NotFoundError extends AppError {
    constructor(message = "Resource not found") {
        super(message, 404);
    }
}

export class UnauthorizedError extends AppError {
    constructor(message = "Authentication required") {
        super(message, 401);
    }
}

export class ValidationError extends AppError {
    issues: unknown;

    constructor(issues: unknown, message = "Invalid request") {
        super(message, 400);
        this.issues = issues;
    }
}

/** The user's plan does not allow this; upgrading would. */
export class PlanLimitError extends AppError {
    constructor(message: string) {
        super(message, 403);
    }
}
