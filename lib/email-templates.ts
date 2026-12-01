import "dotenv/config"

// Email-safe HTML: table layout and inline styles only (no external CSS,
// fonts or images), using the same tokens as the app's auth screens.

type Template = { subject: string; html: string; text: string };

const color = {
    bg: "#000000",
    card: "#0C0C0F",
    border: "#1F1F26",
    text: "#FFFFFF",
    muted: "#8A8A94",
    accent: "#22D3EE",
    onAccent: "#0B1020",
};

const FONT = "Mulish, Helvetica, Arial, sans-serif";
const FOOTER = "Wallet Wise · Este é um e-mail automático, não responda.";

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function paragraph(text: string): string {
    return `<p style="margin:0 0 20px;font-family:${FONT};font-size:16px;line-height:1.6;color:${color.muted};">${text}</p>`;
}

function codeBlock(otp: string): string {
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 24px;">
  <tr>
    <td align="center" style="background:${color.bg};border:1px solid ${color.accent};border-radius:12px;padding:22px 12px 22px 23px;font-family:${FONT};font-size:36px;font-weight:800;letter-spacing:0.3em;color:${color.text};font-variant-numeric:tabular-nums;">${escapeHtml(otp)}</td>
  </tr>
</table>`;
}

function button(label: string, href: string): string {
    return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 24px;">
  <tr>
    <td align="center" bgcolor="${color.accent}" style="border-radius:12px;">
      <a href="${escapeHtml(href)}" target="_blank" style="display:inline-block;padding:16px 32px;font-family:${FONT};font-size:15px;font-weight:700;color:${color.onAccent};text-decoration:none;border-radius:12px;">${label}</a>
    </td>
  </tr>
</table>`;
}

function layout({ preheader, heading, body, footerNote }: {
    preheader: string;
    heading: string;
    body: string;
    footerNote: string;
}): string {
    return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="supported-color-schemes" content="dark">
<title>${heading}</title>
</head>
<body style="margin:0;padding:0;background:${color.bg};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${color.bg}" style="background:${color.bg};">
  <tr>
    <td align="center" style="padding:40px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
        <tr>
          <td style="padding:0 0 24px;font-family:${FONT};font-size:24px;letter-spacing:-0.02em;">
            <span style="font-weight:700;color:${color.text};">wallet</span><span style="font-weight:400;color:${color.muted};">wise</span>
          </td>
        </tr>
        <tr>
          <td style="background:${color.card};border:1px solid ${color.border};border-radius:16px;padding:40px;">
            <h1 style="margin:0 0 16px;font-family:${FONT};font-size:28px;font-weight:800;line-height:1.15;letter-spacing:-0.02em;color:${color.text};">${heading}</h1>
            ${body}
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr><td style="border-top:1px solid ${color.border};padding-top:20px;font-family:${FONT};font-size:12px;line-height:1.6;color:${color.muted};">${footerNote}</td></tr>
            </table>
          </td>
        </tr>
        <tr>
          <td align="center" style="padding:24px 0 0;font-family:${FONT};font-size:12px;color:${color.muted};">${FOOTER}</td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

export function verificationCodeEmail(otp: string): Template {
    const footerNote = "Se você não criou uma conta, ignore este e-mail.";
    return {
        subject: `Seu código de verificação: ${otp}`,
        html: layout({
            preheader: `Seu código é ${escapeHtml(otp)}`,
            heading: "Confirme seu e-mail",
            body: paragraph("Use o código abaixo para ativar sua conta Wallet Wise.")
                + codeBlock(otp)
                + paragraph("O código expira em 10 minutos."),
            footerNote,
        }),
        text: `Confirme seu e-mail\n\nUse o código abaixo para ativar sua conta Wallet Wise.\n\n${otp}\n\nO código expira em 10 minutos.\n\n${footerNote}\n\n${FOOTER}`,
    };
}

export function passwordResetCodeEmail(otp: string): Template {
    const footerNote = "Se não foi você, ignore este e-mail. Sua senha continua a mesma.";
    const expiry = "O código expira em 10 minutos. Ao redefinir, encerraremos as sessões abertas em outros dispositivos.";
    return {
        subject: `Código para redefinir sua senha: ${otp}`,
        html: layout({
            preheader: `Seu código é ${escapeHtml(otp)}`,
            heading: "Redefinir senha",
            body: paragraph("Recebemos um pedido para redefinir a senha da sua conta.")
                + codeBlock(otp)
                + paragraph(expiry),
            footerNote,
        }),
        text: `Redefinir senha\n\nRecebemos um pedido para redefinir a senha da sua conta.\n\n${otp}\n\n${expiry}\n\n${footerNote}\n\n${FOOTER}`,
    };
}

export function signUpAttemptEmail(): Template {
    const loginUrl = `${process.env.FRONTEND_URL ?? ""}/login`;
    const intro = "Alguém tentou criar uma conta Wallet Wise com este e-mail. Se foi você, entre na sua conta ou redefina sua senha.";
    const footerNote = "Se não foi você, pode ignorar este e-mail.";
    return {
        subject: "Tentativa de cadastro com seu e-mail",
        html: layout({
            preheader: "Alguém tentou criar uma conta com este e-mail.",
            heading: "Você já tem uma conta",
            body: paragraph(intro) + button("Ir para o login", loginUrl),
            footerNote,
        }),
        text: `Você já tem uma conta\n\n${intro}\n\nIr para o login: ${loginUrl}\n\n${footerNote}\n\n${FOOTER}`,
    };
}
