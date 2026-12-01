// Keep in sync with finance-app-frontend/lib/validations/auth.ts.
// Applied wherever a password is created or changed. Sign-in is left alone so
// accounts created before the policy can still log in.

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

const rules = [
    { test: (pw: string) => pw.length >= PASSWORD_MIN_LENGTH, message: `A senha deve ter pelo menos ${PASSWORD_MIN_LENGTH} caracteres.` },
    { test: (pw: string) => /[A-Z]/.test(pw), message: "A senha deve ter pelo menos uma letra maiúscula." },
    { test: (pw: string) => /\d/.test(pw), message: "A senha deve ter pelo menos um número." },
    { test: (pw: string) => pw.length <= PASSWORD_MAX_LENGTH, message: `A senha deve ter no máximo ${PASSWORD_MAX_LENGTH} caracteres.` },
];

/** Returns the message of the first rule the password fails, or null when it passes. */
export function checkPasswordPolicy(password: string): string | null {
    return rules.find((rule) => !rule.test(password))?.message ?? null;
}
